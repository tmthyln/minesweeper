/**
 * Headless games for testing and benchmarking agents (runs in the worker, Node, or tests).
 */
import {Game, type GameConfig} from '../engine/game'
import {mulberry32, type Rng} from '../engine/rng'
import {maxDegree, topology} from '../engine/topology'
import {type AgentId, agentStep} from './agents'
import {type AnalyzeOptions} from './analyze'

export interface SimResult {
    seed: number
    outcome: 'won' | 'lost' | 'stuck'
    steps: number
    guesses: number
    /** fraction of safe cells opened */
    progress: number
    /** total time spent inside the agent, ms */
    agentMs: number
    maxStepMs: number
}

export interface SimOptions {
    maxSteps?: number
    /** Solver options (rule tiers, search budget) for the 'solver' agent. */
    options?: Partial<AnalyzeOptions>
}

export function simulate(config: GameConfig, seed: number, agent: AgentId, {maxSteps = 100_000, options}: SimOptions = {}): SimResult {
    const game = new Game(config, seed)
    const rng = mulberry32(seed ^ 0x9e3779b9)
    const {board} = game
    let steps = 0, guesses = 0, agentMs = 0, maxStepMs = 0
    let outcome: SimResult['outcome'] = 'stuck'

    while (!game.over && steps < maxSteps) {
        const t0 = performance.now()
        const totalMines = config.mineModel.kind === 'count' ? board.mineCount : 0
        const step = agentStep(agent, board.hiddenState(), {mineModel: config.mineModel, totalMines, rng, options})
        const dt = performance.now() - t0
        agentMs += dt
        maxStepMs = Math.max(maxStepMs, dt)
        steps++
        if (game.phase === 'first_select') {
            // The safe first click can go anywhere; the agents don't know that, so pick for them.
            step.actions = [{type: 'select', pos: openingCell(config, rng)}]
            step.rule = 'opening'
        } else if (step.actions.length === 0) {
            // The original agents left the first click to the human; make it for them.
            if (board.openCells > 0) break
            step.actions = [{type: 'select', pos: openingCell(config, rng)}]
            step.rule = 'opening'
        }
        if (step.rule === 'guess' || step.rule === 'choose_random') guesses++
        if (game.phase === 'first_select') {
            const first = step.actions.find(a => a.type === 'select')
            if (!first || first.type !== 'select') break
            game.firstSelect(first.pos, 'agent')
        } else {
            game.apply(step.actions, 'agent')
        }
    }
    if (game.phase === 'won') outcome = 'won'
    else if (game.phase === 'lost') outcome = 'lost'

    const safeCells = board.size - board.mineCount
    const safeOpen = board.openCells - board.openMines
    return {seed, outcome, steps, guesses, progress: safeCells ? safeOpen / safeCells : 1, agentMs, maxStepMs}
}

export interface BenchSummary {
    games: number
    won: number
    lost: number
    stuck: number
    winRate: number
    meanProgress: number
    meanGuesses: number
    meanStepMs: number
    maxStepMs: number
}

export function summarize(results: SimResult[]): BenchSummary {
    const n = results.length || 1
    const steps = results.reduce((s, r) => s + r.steps, 0) || 1
    const won = results.filter(r => r.outcome === 'won').length
    return {
        games: results.length,
        won,
        lost: results.filter(r => r.outcome === 'lost').length,
        stuck: results.filter(r => r.outcome === 'stuck').length,
        winRate: won / n,
        meanProgress: results.reduce((s, r) => s + r.progress, 0) / n,
        meanGuesses: results.reduce((s, r) => s + r.guesses, 0) / n,
        meanStepMs: results.reduce((s, r) => s + r.agentMs, 0) / steps,
        maxStepMs: Math.max(0, ...results.map(r => r.maxStepMs)),
    }
}

/**
 * A random first click. Cells away from the edge are preferred, since the safe first click
 * then clears a full neighbourhood and opens a bigger area.
 */
export function openingCell(config: GameConfig, rng: Rng): number {
    const topo = topology(config.width, config.height, config.shape)
    const full = maxDegree(config.shape ?? 'square')
    const inner: number[] = []
    for (let i = 0; i < topo.size; i++) if (topo.degree(i) === full) inner.push(i)
    const pool = inner.length ? inner : Array.from({length: topo.size}, (_, i) => i)
    return pool[Math.floor(rng() * pool.length)]
}
