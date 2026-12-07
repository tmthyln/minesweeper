/**
 * Density sweeps (issue #5): the boards a sweep plays, Wilson intervals, how the work is split,
 * and the exported rows.
 */
import {describe, expect, it} from 'vitest'
import {presetConfig, PRESETS} from '../src/engine/presets'
import {simulate} from '../src/solver/simulate'
import {coarseToFine, newRun, record, SWEEP_AGENTS, sweepCsv, sweepJson, sweepPoints, sweepRows, sweepTasks, wilson} from '../src/solver/sweep'

describe('sweep points', () => {
    it('rounds densities to mine counts on fixed-count boards, dropping repeats', () => {
        const ps = sweepPoints(PRESETS.beginner.config, {kind: 'density', from: 0.1, to: 0.2, step: 0.005})
        const mines = ps.map(p => p.mines)
        expect(mines[0]).toBe(8) // 0.1 * 81
        expect(mines[mines.length - 1]).toBe(16)
        expect(new Set(mines).size).toBe(mines.length)
        for (const p of ps) {
            expect(p.config.mineModel).toEqual({kind: 'count', mines: p.mines})
            expect(p.density).toBeCloseTo(p.mines! / 81, 12)
        }
    })

    it('sets the probability on density boards, including both ends', () => {
        const ps = sweepPoints(PRESETS.classic.config, {kind: 'density', from: 0.1, to: 0.3, step: 0.05})
        expect(ps.map(p => p.density)).toEqual([0.1, 0.15, 0.2, 0.25, 0.3])
        expect(ps.every(p => p.mines === null && p.config.mineModel.kind === 'density')).toBe(true)
        // reversed ranges work too
        expect(sweepPoints(PRESETS.classic.config, {kind: 'density', from: 0.3, to: 0.1, step: 0.05})).toHaveLength(5)
    })

    it('takes a list of mine counts, sorted and clamped to what the board holds', () => {
        const hex = presetConfig('beginner', 'hex') // 91 cells, 7 cleared by the first click
        const ps = sweepPoints(hex, {kind: 'mines', counts: [30, 10, 10, 500]})
        expect(ps.map(p => p.mines)).toEqual([10, 30, 84])
        expect(ps.every(p => p.config.shape === 'hex' && p.config.radius === 5)).toBe(true)
    })
})

describe('wilson interval', () => {
    it('matches known values', () => {
        const [lo, hi] = wilson(81, 100)
        expect(lo).toBeCloseTo(0.7222, 3)
        expect(hi).toBeCloseTo(0.8749, 3)
        expect(wilson(0, 50)[0]).toBe(0)
        expect(wilson(0, 50)[1]).toBeCloseTo(0.0714, 3)
        expect(wilson(50, 50)[1]).toBe(1)
        expect(wilson(0, 0)).toEqual([0, 1])
    })
})

describe('sweep tasks', () => {
    it('orders points coarse to fine', () => {
        expect(coarseToFine(5)).toEqual([0, 4, 2, 1, 3])
        for (const n of [1, 2, 7, 16, 33]) expect([...coarseToFine(n)].sort((a, b) => a - b)).toEqual(Array.from({length: n}, (_, i) => i))
    })

    it('covers every game of every cell exactly once', () => {
        for (const [points, agents, games, workers] of [[6, 4, 100, 15], [1, 1, 5000, 8], [20, 5, 50, 1]]) {
            const seen = new Map<string, number>()
            for (const t of sweepTasks(points, agents, games, workers)) {
                expect(t.count).toBeLessThanOrEqual(250)
                for (let k = t.first; k < t.first + t.count; k++) {
                    const key = `${t.point}/${t.agent}/${k}`
                    seen.set(key, (seen.get(key) ?? 0) + 1)
                }
            }
            expect(seen.size).toBe(points * agents * games)
            expect([...seen.values()].every(v => v === 1)).toBe(true)
        }
    })
})

describe('sweep run', () => {
    const spec = {
        config: PRESETS.beginner.config,
        axis: {kind: 'mines' as const, counts: [8, 14]},
        agents: SWEEP_AGENTS.filter(a => a.id === 'pair' || a.id === 'exact'),
        games: 40,
        startSeed: 300,
    }

    const play = (order: (t: ReturnType<typeof sweepTasks>[number]) => number) => {
        const run = newRun(spec, 0)
        const tasks = sweepTasks(run.points.length, spec.agents.length, spec.games, 4).sort((a, b) => order(a) - order(b))
        for (const t of tasks) {
            const a = spec.agents[t.agent]
            const results = Array.from({length: t.count}, (_, k) => simulate(run.points[t.point].config, spec.startSeed + t.first + k, a.agent, {options: a.options}))
            record(run, t, t.first, results)
        }
        return run
    }

    it('gives the same results whatever order the tasks finish in', () => {
        const a = play(() => 0)
        const b = play(t => -t.first - 100 * t.agent)
        const strip = (rows: ReturnType<typeof sweepRows>) => rows.map(r => ({...r, msPerMove: 0}))
        expect(strip(sweepRows(b))).toEqual(strip(sweepRows(a)))
    })

    it('plays the same boards for every agent (paired seeds)', () => {
        const run = play(() => 0)
        for (const [pi] of run.points.entries()) {
            const seeds = run.cells.map(row => row[pi].results.map(r => r?.seed))
            expect(seeds[1]).toEqual(seeds[0])
            expect(seeds[0]).toEqual(Array.from({length: 40}, (_, k) => 300 + k))
        }
    })

    it('exports rows with intervals, CSV and JSON', () => {
        const run = play(() => 0)
        const rows = sweepRows(run)
        expect(rows).toHaveLength(4)
        for (const r of rows) {
            expect(r.games).toBe(40)
            expect(r.won + r.lost + r.stuck).toBe(40)
            expect(r.winLow).toBeLessThanOrEqual(r.winRate)
            expect(r.winHigh).toBeGreaterThanOrEqual(r.winRate)
        }
        const csv = sweepCsv(run).trim().split('\n')
        expect(csv[0]).toMatch(/^agent,density,mines,games,won,/)
        expect(csv).toHaveLength(5)
        expect(csv[1]).toMatch(/^pair,0\.098765,8,40,/)
        const json = JSON.parse(sweepJson(run)) as {outcomes: {agent: string, byPoint: string[]}[], rows: unknown[]}
        expect(json.rows).toHaveLength(4)
        expect(json.outcomes[0].byPoint[0]).toMatch(/^[wls]{40}$/)
    })
})
