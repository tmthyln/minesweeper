/**
 * Agent benchmark (Phase 3). Skipped unless BENCH=1:
 *   BENCH=1 npx vitest run test/bench.test.ts
 * Prints win rate and per-move latency for the classic agent and each solver tier.
 */
import {describe, it} from 'vitest'
import {PRESETS} from '../src/engine/presets'
import {topology} from '../src/engine/topology'
import {Game} from '../src/engine/game'
import {type HiddenBoardState} from '../src/engine/board'
import {mulberry32} from '../src/engine/rng'
import {flagAllObvious, superchordOnce} from '../src/solver/classicRules'
import {analyze} from '../src/solver/analyze'
import {type SimOptions, simulate, summarize} from '../src/solver/simulate'
import {type AgentId} from '../src/solver/agents'

const GAMES = Number(process.env.BENCH_GAMES ?? 300)

describe.skipIf(!process.env.BENCH)('benchmark', () => {
    it('win rates', () => {
        const tiers: [string, AgentId, SimOptions][] = [
            ['strategic (classic)', 'strategic', {}],
            ['solver: trivial + local guess', 'solver', {options: {level: 'trivial'}}],
            ['solver: + pair rule', 'solver', {options: {level: 'pair'}}],
            ['solver: + exact probabilities', 'solver', {}],
        ]
        const rows: Record<string, string | number>[] = []
        for (const preset of ['beginner', 'intermediate', 'expert', 'classic'] as const) {
            for (const [name, agent, opts] of tiers) {
                const s = summarize(Array.from({length: GAMES}, (_, k) => simulate(PRESETS[preset].config, 5000 + k, agent, opts)))
                rows.push({
                    preset, agent: name,
                    'win %': +(100 * s.winRate).toFixed(1),
                    'stuck %': +(100 * s.stuck / s.games).toFixed(1),
                    'cleared %': +(100 * s.meanProgress).toFixed(1),
                    'ms/move': +s.meanStepMs.toFixed(3),
                    'max ms': +s.maxStepMs.toFixed(1),
                })
            }
        }
        console.table(rows)
    }, 600_000)

    it('rule latency: classic convolutions vs frontier propagation', () => {
        const rows: Record<string, string | number>[] = []
        for (const [name, w, h, mines] of [['expert', 30, 16, 99], ['classic', 40, 23, 184], ['100x100', 100, 100, 2000]] as const) {
            topology(w, h)
            // mid-game positions from solver play
            const states: HiddenBoardState[] = []
            for (let seed = 1; seed <= 20; seed++) {
                const game = new Game({...PRESETS.expert.config, width: w, height: h, mineModel: {kind: 'count', mines}}, seed)
                const rng = mulberry32(seed)
                game.firstSelect(Math.floor(rng() * game.board.size))
                for (let k = 0; k < 15 && !game.over; k++) {
                    const a = analyze(game.board.hiddenState(), {mineModel: {kind: 'count', mines}, totalMines: game.board.mineCount, deterministicOnly: true})
                    if (!a.safe.length) break
                    game.apply(a.safe.slice(0, 3).map(pos => ({type: 'select' as const, pos})), 'agent')
                }
                states.push(game.board.hiddenState())
            }
            const time = (f: () => void, reps = 20) => {
                const t0 = performance.now()
                for (let r = 0; r < reps; r++) f()
                return (performance.now() - t0) / reps / states.length
            }
            const model = {kind: 'count', mines} as const
            rows.push({
                board: name,
                'classic rules ms': +time(() => states.forEach(s => { flagAllObvious(s); superchordOnce(s) })).toFixed(3),
                'trivial ms': +time(() => states.forEach(s => analyze(s, {mineModel: model, totalMines: mines, level: 'trivial', deterministicOnly: true}))).toFixed(3),
                'trivial+pair ms': +time(() => states.forEach(s => analyze(s, {mineModel: model, totalMines: mines, deterministicOnly: true}))).toFixed(3),
                'full + probabilities ms': +time(() => states.forEach(s => analyze(s, {mineModel: model, totalMines: mines, probabilities: true})), 5).toFixed(3),
            })
        }
        console.table(rows)
    }, 600_000)
})
