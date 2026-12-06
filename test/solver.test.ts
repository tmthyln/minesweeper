/**
 * Phase 3 solver: soundness (never wrong about certainties), exactness of probabilities
 * against brute force, and win rates on the standard presets.
 */
import {describe, expect, it} from 'vitest'
import {type HiddenBoardState, SquareBoard} from '../src/engine/board'
import {Game} from '../src/engine/game'
import {presetConfig, PRESETS} from '../src/engine/presets'
import {mulberry32} from '../src/engine/rng'
import {numberMines} from '../src/engine/seeders'
import {type Shape, topology} from '../src/engine/topology'
import {agentStep} from '../src/solver/agents'
import {analyze} from '../src/solver/analyze'
import {simulate, summarize} from '../src/solver/simulate'

/** Exhaustive posterior over all layouts consistent with what is visible. */
function bruteForce(state: HiddenBoardState, total: number | null, density: number | null): Float64Array {
    const topo = topology(state.width, state.height, state.shape)
    const size = topo.size
    const isOpen = (i: number) => !state.openable[i] && !state.flags[i]
    const unknown: number[] = []
    for (let i = 0; i < size; i++) if (!isOpen(i)) unknown.push(i)
    const u = unknown.length
    if (u > 20) throw new Error('too many unknowns for brute force')
    const layout = new Uint8Array(size)
    const sums = new Float64Array(size)
    let z = 0
    for (let mask = 0; mask < 1 << u; mask++) {
        let k = 0
        for (let j = 0; j < u; j++) {
            const bit = (mask >> j) & 1
            layout[unknown[j]] = bit
            k += bit
        }
        if (total !== null && k !== total) continue
        let ok = true
        for (let i = 0; i < size && ok; i++) {
            if (!isOpen(i)) continue
            let n = 0
            for (const nb of topo.neighbors(i)) n += layout[nb]
            if (n !== state.proximity[i]) ok = false
        }
        if (!ok) continue
        const w = density === null ? 1 : density ** k * (1 - density) ** (u - k)
        z += w
        for (const c of unknown) if (layout[c]) sums[c] += w
    }
    return sums.map(s => s / z)
}

function randomPosition(seed: number, w: number, h: number, mines: number, opens: number) {
    const rng = mulberry32(seed)
    const board = new SquareBoard(w, h, numberMines(mines)(w * h, rng))
    const safe: number[] = []
    for (let i = 0; i < board.size; i++) if (!board.mines[i]) safe.push(i)
    for (let k = 0; k < opens && safe.length; k++) board.select(safe[Math.floor(rng() * safe.length)])
    return board
}

describe('analyze: soundness', () => {
    it.each<Shape>(['square', 'hex', 'tri'])('never marks a mine safe or a safe cell as a mine (%s)', shape => {
        let checked = 0
        for (let seed = 1; seed <= 150; seed++) {
            const id = (['beginner', 'intermediate', 'expert'] as const)[seed % 3]
            const game = new Game(presetConfig(id, shape), seed)
            const rng = mulberry32(seed)
            for (let step = 0; step < 400 && !game.over; step++) {
                const state = game.board.hiddenState()
                const s = agentStep('solver', state, {mineModel: game.config.mineModel, totalMines: game.board.mineCount, rng})
                const a = s.analysis!
                for (const c of a.safe) expect(game.board.mines[c], `seed ${seed} safe ${c}`).toBe(0)
                for (const c of a.mines) expect(game.board.mines[c], `seed ${seed} mine ${c}`).toBe(1)
                checked += a.safe.length + a.mines.length
                if (!s.actions.length) break
                if (game.phase === 'first_select') game.firstSelect((s.actions[0] as {pos: number}).pos)
                else game.apply(s.actions, 'agent')
            }
        }
        expect(checked).toBeGreaterThan(1000)
    })

    it('ignores wrong flags unless told to trust them', () => {
        const board = randomPosition(7, 9, 9, 10, 3)
        // flag a safe hidden cell next to the frontier
        let wrong = -1
        for (let i = 0; i < board.size && wrong < 0; i++) if (!board.open[i] && !board.mines[i]) wrong = i
        board.toggleFlag(wrong)
        const a = analyze(board.hiddenState(), {mineModel: {kind: 'count', mines: 10}, totalMines: board.mineCount})
        for (const c of a.mines) expect(board.mines[c]).toBe(1)
        for (const c of a.safe) expect(board.mines[c]).toBe(0)
    })
})

describe('analyze: exact probabilities', () => {
    /** Open random safe cells until few unknowns remain, then compare with brute force. */
    const check = (model: 'count' | 'density', w: number, h: number, mines: number, shape: Shape = 'square') => {
        let compared = 0, probabilistic = 0
        const cells = topology(w, h, shape).size
        for (let seed = 1; seed <= 300; seed++) {
            const rng = mulberry32(seed)
            const board = new SquareBoard(w, h, numberMines(mines)(cells, rng), {shape})
            const safe: number[] = []
            for (let i = 0; i < board.size; i++) if (!board.mines[i]) safe.push(i)
            const target = 10 + (seed % 7)
            while (board.size - board.openCells > target) board.select(safe[Math.floor(rng() * safe.length)])
            const state = board.hiddenState()
            if (board.completed) continue
            const a = analyze(state, {
                mineModel: model === 'count' ? {kind: 'count', mines} : {kind: 'density', probability: 0.2},
                totalMines: mines, budget: 1e7, probabilities: true,
            })
            const truth = bruteForce(state, model === 'count' ? mines : null, model === 'density' ? 0.2 : null)
            for (const c of a.safe) expect(truth[c], `seed ${seed} safe ${c}`).toBeCloseTo(0, 12)
            for (const c of a.mines) expect(truth[c], `seed ${seed} mine ${c}`).toBeCloseTo(1, 12)
            if (a.probability) {
                for (let i = 0; i < board.size; i++) {
                    if (!state.openable[i]) continue
                    expect(a.probability[i], `seed ${seed} cell ${i}`).toBeCloseTo(truth[i], 9)
                }
                probabilistic++
            }
            compared++
        }
        return {compared, probabilistic}
    }

    it('matches brute force for a fixed mine count', () => {
        const {compared, probabilistic} = check('count', 6, 5, 7)
        expect(compared).toBeGreaterThan(200)
        expect(probabilistic).toBeGreaterThan(20)
    })

    it('matches brute force for a density prior', () => {
        const {compared, probabilistic} = check('density', 6, 5, 6)
        expect(compared).toBeGreaterThan(200)
        expect(probabilistic).toBeGreaterThan(20)
    })

    it('matches brute force on hex boards (fixed count)', () => {
        const {compared, probabilistic} = check('count', 5, 5, 6, 'hex') // radius 2: 19 cells
        expect(compared).toBeGreaterThan(200)
        expect(probabilistic).toBeGreaterThan(20)
    })

    it('matches brute force on hex boards (density prior)', () => {
        const {compared, probabilistic} = check('density', 5, 5, 5, 'hex')
        expect(compared).toBeGreaterThan(200)
        expect(probabilistic).toBeGreaterThan(20)
    })

    it('matches brute force on triangle boards (fixed count)', () => {
        const {compared, probabilistic} = check('count', 6, 4, 6, 'tri') // 24 cells
        expect(compared).toBeGreaterThan(200)
        expect(probabilistic).toBeGreaterThan(20)
    })

    it('matches brute force on triangle boards (density prior)', () => {
        const {compared, probabilistic} = check('density', 6, 4, 5, 'tri')
        expect(compared).toBeGreaterThan(200)
        expect(probabilistic).toBeGreaterThan(20)
    })

    it('finds certainties that need the global mine count', () => {
        // 3x1 [1][?][?] with one mine in total: the trivial rule finds the mine at x=1;
        // once it is flagged, only the mine count shows x=2 is safe.
        const board = new SquareBoard(3, 1, Uint8Array.of(0, 1, 0))
        board.select(0)
        const opts = {mineModel: {kind: 'count', mines: 1} as const, totalMines: 1}
        expect(analyze(board.hiddenState(), opts).mines).toEqual([1])
        board.toggleFlag(1)
        const a = analyze(board.hiddenState(), opts)
        expect(a.stats.rule).toBe('enumeration')
        expect(a.safe).toEqual([2])
    })
})

describe('agents: win rates', () => {
    const run = (preset: keyof typeof PRESETS, games: number, agent: 'solver' | 'strategic' = 'solver') =>
        summarize(Array.from({length: games}, (_, k) => simulate(PRESETS[preset].config, 1000 + k, agent)))

    it('solver wins most beginner games', () => {
        const s = run('beginner', 200)
        expect(s.winRate).toBeGreaterThan(0.85)
    })

    it('solver wins a solid share of intermediate games', () => {
        const s = run('intermediate', 100)
        expect(s.winRate).toBeGreaterThan(0.65)
    })

    it('solver wins a reasonable share of expert games', () => {
        const s = run('expert', 60)
        expect(s.winRate).toBeGreaterThan(0.25)
    })

    it('solver wins most hexagon intermediate games', () => {
        const config = presetConfig('intermediate', 'hex')
        const s = summarize(Array.from({length: 100}, (_, k) => simulate(config, 1000 + k, 'solver')))
        expect(s.winRate).toBeGreaterThan(0.8)
    })

    it('classic strategic agent never loses (it never guesses) but often gets stuck', () => {
        const s = run('beginner', 100, 'strategic')
        expect(s.lost).toBe(0)
        expect(s.stuck).toBeGreaterThan(0)
    })
})

describe('game: first click', () => {
    it('keeps the mine count on fixed-count boards and opens an empty area', () => {
        for (let seed = 1; seed <= 50; seed++) {
            const game = new Game(PRESETS.expert.config, seed)
            game.firstSelect(0)
            expect(game.board.mineCount).toBe(99)
            expect(game.board.proximity[0]).toBe(0)
        }
    })

    it('deletes the cleared mines on density boards, like the original', () => {
        const config = {...PRESETS.classic.config, goodFirstSelect: true}
        const game = new Game(config, 3)
        const before = game.board.mineCount
        const pos = 5 * config.width + 5
        const around = [pos, ...game.board.topo.neighbors(pos)].reduce((s, c) => s + game.board.mines[c], 0)
        game.firstSelect(pos)
        expect(game.board.mineCount).toBe(before - around)
    })
})
