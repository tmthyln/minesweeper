/**
 * Density sweeps: win rates of several agents across mine densities on one board (issue #5).
 * Pure code shared by the browser (a pool of Web Workers) and the headless script
 * (`npm run sweep`, worker threads). Every agent plays the same seeds at every point, so the
 * comparison between agents is paired.
 */
import {type GameConfig} from '../engine/game'
import {cellCount, clampConfig, describeConfig} from '../engine/presets'
import {type AgentId} from './agents'
import {type WireOptions} from './protocol'
import {type BenchSummary, type SimResult, summarize} from './simulate'

export interface SweepAgent {
    id: string
    name: string
    /** For chart legends and tooltips. */
    short: string
    agent: AgentId
    options?: WireOptions
}

/** The agents and solver rule tiers, in a fixed order (it also fixes their chart colours). */
export const SWEEP_AGENTS: SweepAgent[] = [
    {id: 'strategic', name: 'Original rules (never guesses)', short: 'Original rules', agent: 'strategic'},
    {id: 'trivial', name: 'Original rules + guessing', short: 'Original + guessing', agent: 'solver', options: {level: 'trivial'}},
    {id: 'pair', name: '+ pair rule', short: '+ pair rule', agent: 'solver', options: {level: 'pair'}},
    {id: 'exact', name: '+ exact odds (full solver)', short: 'Full solver', agent: 'solver', options: {level: 'exact'}},
    {id: 'random', name: 'Random clicks', short: 'Random', agent: 'random'},
]

export type SweepAxis =
    /** Densities from..to (fractions, inclusive). Fixed-count boards round to a mine count. */
    | {kind: 'density', from: number, to: number, step: number}
    /** Explicit mine counts (the board becomes fixed-count). */
    | {kind: 'mines', counts: number[]}

export interface SweepPoint {
    config: GameConfig
    /** Mines per cell: the probability on density boards, mines / cells on fixed-count ones. */
    density: number
    /** The mine count on fixed-count boards, null on density boards. */
    mines: number | null
}

export interface SweepSpec {
    config: GameConfig
    axis: SweepAxis
    agents: SweepAgent[]
    games: number
    startSeed: number
}

const MAX_POINTS = 60

/** The boards a sweep plays, in increasing density, without duplicates. */
export function sweepPoints(base: GameConfig, axis: SweepAxis): SweepPoint[] {
    const cells = cellCount(clampConfig(base))
    const out: SweepPoint[] = []
    const seen = new Set<string>()
    const add = (config: GameConfig) => {
        const c = clampConfig(config)
        const m = c.mineModel
        const key = m.kind === 'count' ? `n${m.mines}` : `p${m.probability.toFixed(6)}`
        if (seen.has(key)) return
        seen.add(key)
        out.push(m.kind === 'count'
            ? {config: c, density: m.mines / cells, mines: m.mines}
            : {config: c, density: m.probability, mines: null})
    }
    if (axis.kind === 'density') {
        const step = Math.max(0.001, Math.abs(axis.step))
        const lo = Math.min(axis.from, axis.to), hi = Math.max(axis.from, axis.to)
        for (let k = 0; k < MAX_POINTS; k++) {
            const p = Math.round((lo + k * step) * 1e6) / 1e6
            if (p > hi + 1e-9) break
            add(base.mineModel.kind === 'count'
                ? {...base, mineModel: {kind: 'count', mines: Math.round(p * cells)}}
                : {...base, mineModel: {kind: 'density', probability: p}})
        }
    } else {
        for (const n of axis.counts.slice(0, MAX_POINTS)) add({...base, mineModel: {kind: 'count', mines: n}})
    }
    return out.sort((a, b) => a.density - b.density)
}

/** Wilson score interval for k successes in n trials (95% by default). */
export function wilson(k: number, n: number, z = 1.96): [number, number] {
    if (n === 0) return [0, 1]
    const p = k / n, z2 = z * z
    const centre = (p + z2 / (2 * n)) / (1 + z2 / n)
    const half = (z / (1 + z2 / n)) * Math.sqrt(p * (1 - p) / n + z2 / (4 * n * n))
    return [Math.max(0, centre - half), Math.min(1, centre + half)]
}

/** A slice of one (point, agent) cell's games, sized so the work spreads over every worker. */
export interface SweepTask {
    point: number
    agent: number
    /** game indices [first, first + count); game k plays seed startSeed + k */
    first: number
    count: number
}

/**
 * Splits the sweep into tasks. Points are visited coarse to fine (ends, middle, quarters...)
 * so a partial run already shows the shape of every curve.
 */
export function sweepTasks(points: number, agents: number, games: number, workers: number): SweepTask[] {
    const total = points * agents * games
    const chunk = Math.max(10, Math.min(250, Math.ceil(total / Math.max(1, workers * 4))))
    const tasks: SweepTask[] = []
    for (const point of coarseToFine(points)) {
        for (let first = 0; first < games; first += chunk) {
            for (let agent = 0; agent < agents; agent++) tasks.push({point, agent, first, count: Math.min(chunk, games - first)})
        }
    }
    return tasks
}

export function coarseToFine(n: number): number[] {
    if (n <= 0) return []
    const order: number[] = [0]
    if (n > 1) order.push(n - 1)
    const seen = new Set(order)
    for (let parts = 2; order.length < n; parts *= 2) {
        for (let j = 1; j < parts; j += 2) {
            const i = Math.round((j * (n - 1)) / parts)
            if (!seen.has(i)) {
                seen.add(i)
                order.push(i)
            }
        }
    }
    return order
}

/** Results for one agent at one point, indexed by game (holes while the run is going). */
export interface SweepCell {
    results: (SimResult | undefined)[]
    done: number
    summary: BenchSummary | null
}

export interface SweepRun {
    spec: SweepSpec
    points: SweepPoint[]
    /** cells[agent][point] */
    cells: SweepCell[][]
    startedAt: number
    finishedAt: number | null
}

export function newRun(spec: SweepSpec, startedAt = Date.now()): SweepRun {
    const points = sweepPoints(spec.config, spec.axis)
    const cells = spec.agents.map(() => points.map(() => ({results: [], done: 0, summary: null})))
    return {spec, points, cells, startedAt, finishedAt: null}
}

/** Files a batch of results (from game index `first` on) into the run. */
export function record(run: SweepRun, task: Pick<SweepTask, 'point' | 'agent'>, first: number, results: SimResult[]): void {
    const cell = run.cells[task.agent][task.point]
    results.forEach((r, k) => {
        if (!cell.results[first + k]) cell.done++
        cell.results[first + k] = r
    })
    cell.summary = summarize(cell.results.filter((r): r is SimResult => r !== undefined))
}

export interface SweepRow {
    agent: string
    agentName: string
    density: number
    mines: number | null
    games: number
    won: number
    lost: number
    stuck: number
    winRate: number
    winLow: number
    winHigh: number
    cleared: number
    guessesPerGame: number
    msPerMove: number
}

export function sweepRows(run: SweepRun): SweepRow[] {
    const rows: SweepRow[] = []
    run.spec.agents.forEach((a, ai) => run.points.forEach((p, pi) => {
        const s = run.cells[ai][pi].summary
        if (!s || !s.games) return
        const [lo, hi] = wilson(s.won, s.games)
        rows.push({
            agent: a.id, agentName: a.name, density: p.density, mines: p.mines, games: s.games,
            won: s.won, lost: s.lost, stuck: s.stuck, winRate: s.winRate, winLow: lo, winHigh: hi,
            cleared: s.meanProgress, guessesPerGame: s.meanGuesses, msPerMove: s.meanStepMs,
        })
    }))
    return rows
}

export function sweepCsv(run: SweepRun): string {
    const head = 'agent,density,mines,games,won,lost,stuck,win_rate,win_low,win_high,cleared,guesses_per_game,ms_per_move'
    const f = (v: number, d = 4) => (Number.isFinite(v) ? +v.toFixed(d) : '')
    const lines = sweepRows(run).map(r => [
        r.agent, f(r.density, 6), r.mines ?? '', r.games, r.won, r.lost, r.stuck,
        f(r.winRate), f(r.winLow), f(r.winHigh), f(r.cleared), f(r.guessesPerGame, 3), f(r.msPerMove, 3),
    ].join(','))
    return [head, ...lines].join('\n') + '\n'
}

/**
 * The run as JSON: the spec, the summary rows, and each cell's outcomes as one letter per game
 * (w/l/s, in seed order) so paired comparisons can be redone from the export.
 */
export function sweepJson(run: SweepRun): string {
    return JSON.stringify({
        board: describeConfig(run.spec.config),
        config: run.spec.config,
        axis: run.spec.axis,
        games: run.spec.games,
        startSeed: run.spec.startSeed,
        agents: run.spec.agents,
        startedAt: new Date(run.startedAt).toISOString(),
        finishedAt: run.finishedAt === null ? null : new Date(run.finishedAt).toISOString(),
        points: run.points.map(p => ({density: p.density, mines: p.mines, config: p.config})),
        rows: sweepRows(run),
        outcomes: run.spec.agents.map((a, ai) => ({
            agent: a.id,
            byPoint: run.cells[ai].map(c => c.results.map(r => (r ? r.outcome[0] : '-')).join('')),
        })),
    }, null, 2)
}
