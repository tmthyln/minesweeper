/**
 * Game session: owns the current Game, the clock, per-difficulty stats, finished-game
 * history (the web stand-in for logutils.save_board), share links, and the assists
 * (hint, odds overlay, autoplay) that talk to the solver worker.
 */
import {computed, onBeforeUnmount, reactive, ref, shallowRef, watch} from 'vue'
import {type Action} from '../engine/actions'
import {Game, type GameConfig} from '../engine/game'
import {clampConfig, describeConfig, PRESETS, presetConfig, type PresetId} from '../engine/presets'
import {type Shape} from '../engine/topology'
import {AGENTS, type AgentId} from '../solver/agents'
import {SolverClient} from '../solver/client'
import {openingCell} from '../solver/simulate'
import {type AnalysisSummary} from '../solver/protocol'
import {load, save} from './storage'

export interface Stats {
    /** unassisted games only (played/won/streaks/best time) */
    played: number
    won: number
    streak: number
    bestStreak: number
    bestTime: number | null
    /** games where hints, odds or autoplay were used */
    assistedPlayed: number
    assistedWon: number
}

export interface HistoryEntry {
    at: number
    config: GameConfig
    seed: number
    outcome: 'won' | 'lost'
    seconds: number
    assisted: boolean
    /** row-major bit strings, like the npz save_board wrote */
    mines: string
    open: string
    flags: string
}

export type Hint = {cell: number, kind: 'safe' | 'mine' | 'guess', probability: number} | null

interface Settings {
    preset: PresetId
    /** Cell shape, applied to every difficulty (each keeps its size and mine count). */
    shape: Shape
    custom: GameConfig
    /** per-preset control preferences (click_to_flag, superchord, double-click time) */
    controls: Partial<Record<PresetId, Partial<Pick<GameConfig, 'clickToFlag' | 'superchord' | 'doubleClickTime'>>>>
    zoom: number
}

const SETTINGS_KEY = 'minesweeper:settings'
const STATS_KEY = 'minesweeper:stats'
const HISTORY_KEY = 'minesweeper:history'

const defaultSettings: Settings = {
    preset: 'beginner',
    shape: 'square',
    custom: {...PRESETS.intermediate.config, radius: 8},
    controls: {},
    zoom: 1,
}

export function statsKey(preset: PresetId, config: GameConfig): string {
    if (preset === 'custom') return `custom ${describeConfig(config)} f${config.forgiveness}${config.goodFirstSelect ? ' safe' : ''}`
    return config.shape && config.shape !== 'square' ? `${preset} ${config.shape}` : preset
}

const emptyStats = (): Stats => ({played: 0, won: 0, streak: 0, bestStreak: 0, bestTime: null, assistedPlayed: 0, assistedWon: 0})

export function encodeShare(config: GameConfig, seed: number): string {
    return btoa(JSON.stringify({c: config, s: seed})).replace(/=+$/, '')
}

export function decodeShare(hash: string): {config: GameConfig, seed: number} | null {
    const m = /[#&]g=([A-Za-z0-9+/]+)/.exec(hash)
    if (!m) return null
    try {
        const {c, s} = JSON.parse(atob(m[1])) as {c: GameConfig, s: number}
        if (typeof s !== 'number' || !c || typeof c.width !== 'number') return null
        return {config: clampConfig(c), seed: s >>> 0}
    } catch {
        return null
    }
}

export function useGame() {
    const settings = reactive<Settings>({...defaultSettings, ...load<Partial<Settings>>(SETTINGS_KEY, {})})
    // stats saved before assisted games were counted lack the assisted fields
    const allStats = reactive<Record<string, Stats>>(Object.fromEntries(
        Object.entries(load<Record<string, Partial<Stats>>>(STATS_KEY, {})).map(([k, v]) => [k, {...emptyStats(), ...v}]),
    ))
    const history = ref<HistoryEntry[]>(load(HISTORY_KEY, []))

    const config = computed<GameConfig>(() => {
        const base = settings.preset === 'custom'
            ? clampConfig({...settings.custom, shape: settings.shape})
            : presetConfig(settings.preset, settings.shape)
        return {...base, ...settings.controls[settings.preset]}
    })

    const shared = decodeShare(location.hash)
    if (shared) {
        settings.preset = 'custom'
        settings.shape = shared.config.shape ?? 'square'
        settings.custom = shared.config
    }

    const game = shallowRef<Game>(new Game(config.value, shared?.seed))
    /** Bumped whenever the board changes; views key off it. */
    const tick = ref(0)
    const assisted = ref(false)
    const now = ref(Date.now())
    const lastAgent = ref<{rule: string, risk: number} | null>(null)

    const solver = new SolverClient()

    // ------------------------------------------------------------------ lifecycle

    function newGame(seed?: number) {
        stopAutoplay()
        game.value = new Game(config.value, seed)
        assisted.value = false
        hint.value = null
        probability.value = null
        lastAgent.value = null
        if (location.hash) window.history.replaceState(null, '', location.pathname + location.search)
        changed()
    }

    function restartBoard() {
        newGame(game.value.seed)
    }

    function changed() {
        tick.value++
        hint.value = null
        if (overlay.value) void refreshOverlay()
        else probability.value = null
        if (game.value.over) onEnd()
    }

    let recordedFor: Game | null = null
    function onEnd() {
        const g = game.value
        if (recordedFor === g) return
        recordedFor = g
        const won = g.phase === 'won'
        const seconds = g.elapsed()
        const key = statsKey(settings.preset, g.config)
        const s = (allStats[key] ??= emptyStats())
        if (assisted.value) {
            s.assistedPlayed++
            if (won) s.assistedWon++
            save(STATS_KEY, allStats)
        } else {
            s.played++
            if (won) {
                s.won++
                s.streak++
                s.bestStreak = Math.max(s.bestStreak, s.streak)
                if (s.bestTime === null || seconds < s.bestTime) s.bestTime = seconds
            } else s.streak = 0
            save(STATS_KEY, allStats)
        }
        const bits = (a: Uint8Array) => Array.from(a, v => (v ? '1' : '0')).join('')
        history.value = [{
            at: Date.now(), config: g.config, seed: g.seed, outcome: won ? 'won' as const : 'lost' as const, seconds,
            assisted: assisted.value, mines: bits(g.board.mines), open: bits(g.board.open), flags: bits(g.board.flags),
        }, ...history.value].slice(0, 20)
        save(HISTORY_KEY, history.value)
    }

    // ------------------------------------------------------------------ actions

    function act(actions: Action[]) {
        const g = game.value
        if (g.phase === 'first_select') {
            const first = actions.find(a => 'pos' in a)
            if (first && 'pos' in first) g.firstSelect(first.pos)
            else return
        } else if (!g.apply(actions)) return
        changed()
    }

    const reveal = (pos: number) => act([{type: 'select', pos}])
    const flag = (pos: number) => act([{type: 'flag', pos}])
    const chord = (pos: number) => act([{type: 'chord', pos}])
    const superchord = () => act([{type: 'superchord'}])
    const surrender = () => act([{type: 'surrender'}])

    // ------------------------------------------------------------------ clock

    const timer = setInterval(() => {
        if (game.value.startedAt !== null && !game.value.over) now.value = Date.now()
    }, 250)
    const elapsed = computed(() => {
        void tick.value
        // `now` refreshes every 250 ms, so it can lag the first move's timestamp
        return Math.max(0, game.value.elapsed(now.value))
    })

    // ------------------------------------------------------------------ assists

    const overlay = ref(false)
    const probability = shallowRef<Float64Array | null>(null)
    const hint = ref<Hint>(null)
    let analysisToken = 0

    const totalMines = () => game.value.board.mineCount

    async function analyzeNow(): Promise<AnalysisSummary | null> {
        const g = game.value
        const token = ++analysisToken
        try {
            const a = await solver.analyze(g.board.hiddenState(), g.config.mineModel, totalMines())
            return token === analysisToken && g === game.value ? a : null
        } catch {
            return null
        }
    }

    async function refreshOverlay() {
        if (game.value.over) {
            probability.value = null
            return
        }
        const a = await analyzeNow()
        if (a) probability.value = a.probability
    }

    watch(overlay, on => {
        if (on) {
            assisted.value = true
            void refreshOverlay()
        } else probability.value = null
    })

    async function showHint() {
        if (game.value.over) return
        assisted.value = true
        const a = await analyzeNow()
        if (!a) return
        if (a.safe.length) hint.value = {cell: a.safe[0], kind: 'safe', probability: 0}
        else if (a.mines.length) hint.value = {cell: a.mines[0], kind: 'mine', probability: 1}
        else if (a.guess >= 0) hint.value = {cell: a.guess, kind: 'guess', probability: a.guessProbability}
        else hint.value = null
    }

    // ------------------------------------------------------------------ autoplay

    const autoplay = reactive<{
        running: boolean
        agent: AgentId
        intervalMs: number
        autoRestart: boolean
        session: {played: number, won: number}
    }>({
        running: false,
        agent: 'solver',
        intervalMs: AGENTS.solver.intervalMs,
        autoRestart: false,
        session: {played: 0, won: 0},
    })
    let loopId = 0

    function startAutoplay() {
        if (autoplay.running) return
        autoplay.running = true
        assisted.value = true
        const id = ++loopId
        void loop(id)
    }

    function stopAutoplay() {
        autoplay.running = false
        loopId++
    }

    const sleep = (ms: number) => new Promise(r => setTimeout(r, ms))

    async function loop(id: number) {
        await sleep(Math.min(autoplay.intervalMs, AGENTS[autoplay.agent].initialDelayMs))
        while (id === loopId) {
            const g = game.value
            if (g.over) {
                autoplay.session.played++
                if (g.phase === 'won') autoplay.session.won++
                if (!autoplay.autoRestart) break
                // long enough to see the result at normal speeds, short when racing
                await sleep(Math.min(1500, Math.max(40, autoplay.intervalMs * 4)))
                if (id !== loopId) return
                game.value = new Game(config.value)
                assisted.value = true
                hint.value = null
                changed()
                continue
            }
            let step
            try {
                step = await solver.step(autoplay.agent, g.board.hiddenState(), g.config.mineModel, totalMines())
            } catch {
                break
            }
            if (id !== loopId || g !== game.value) continue
            let actions = step.actions
            if (g.phase === 'first_select' || (!actions.length && g.board.openCells === 0)) {
                // The safe first click can go anywhere (agents would otherwise all pick the
                // top-left corner), and the original agents left it to the human anyway.
                actions = [{type: 'select', pos: openingCell(g.config, Math.random)}]
                step.rule = 'opening'
            }
            if (!actions.length) {
                lastAgent.value = {rule: 'stuck', risk: 0}
                break
            }
            lastAgent.value = {rule: step.rule, risk: step.risk}
            assisted.value = true
            if (g.phase === 'first_select') {
                const first = actions.find(a => a.type === 'select')
                if (first && first.type === 'select') g.firstSelect(first.pos, 'agent')
            } else g.apply(actions, 'agent')
            changed()
            await sleep(autoplay.intervalMs)
        }
        if (id === loopId) autoplay.running = false
    }

    // ------------------------------------------------------------------ persistence & misc

    let pendingSeed: number | null = null
    watch(settings, s => save(SETTINGS_KEY, s), {deep: true})
    watch(config, (c, old) => {
        // a new difficulty starts a new game; control-only changes apply to the current one
        const shape = (x: GameConfig) => JSON.stringify({...x, clickToFlag: 0, superchord: 0, doubleClickTime: 0})
        if (shape(c) !== shape(old)) {
            newGame(pendingSeed ?? undefined)
            pendingSeed = null
        }
        else {
            game.value.config = c
            tick.value++
        }
    })

    const stats = computed(() => allStats[statsKey(settings.preset, config.value)] ?? emptyStats())

    function shareUrl(): string {
        return `${location.origin}${location.pathname}#g=${encodeShare(game.value.config, game.value.seed)}`
    }

    function exportGame(entry: HistoryEntry | undefined = history.value[0]) {
        if (!entry) return
        const blob = new Blob([JSON.stringify(entry, null, 1)], {type: 'application/json'})
        const a = document.createElement('a')
        a.href = URL.createObjectURL(blob)
        a.download = `minesweeper-${entry.config.shape === 'hex' ? `hex-r${entry.config.radius}` : `${entry.config.shape === 'tri' ? 'tri-' : ''}${entry.config.width}x${entry.config.height}`}-${entry.seed}.json`
        a.click()
        setTimeout(() => URL.revokeObjectURL(a.href), 1000)
    }

    // a pasted share link in an open tab only changes the hash
    function onHashChange() {
        const s = decodeShare(location.hash)
        if (!s) return
        const before = JSON.stringify(config.value)
        settings.preset = 'custom'
        settings.shape = s.config.shape ?? 'square'
        settings.custom = s.config
        // a config change starts the new game from the watcher below; hand it the seed
        if (JSON.stringify(config.value) === before) newGame(s.seed)
        else pendingSeed = s.seed
    }
    window.addEventListener('hashchange', onHashChange)

    onBeforeUnmount(() => {
        window.removeEventListener('hashchange', onHashChange)
        clearInterval(timer)
        stopAutoplay()
        solver.dispose()
    })

    return {
        settings, config, game, tick, elapsed, stats, history, assisted, lastAgent,
        newGame, restartBoard, reveal, flag, chord, superchord, surrender,
        overlay, probability, hint, showHint,
        autoplay, startAutoplay, stopAutoplay,
        shareUrl, exportGame,
    }
}

export type GameSession = ReturnType<typeof useGame>
