/**
 * Agents (minesweeper/agents/*). An agent maps the hidden board state to actions; the UI or
 * the simulator calls it on a timer, as game.py did every tick (agents throttled themselves
 * with TickRepeater: random every 1000 ms after 2000 ms, strategic every 400 ms after 1000 ms).
 *
 * The 'deep' agent (multilayer_agents.py) is not ported: it was an untrained PyTorch stub
 * whose act() returned nothing.
 */
import {Action} from '../engine/actions'
import {type HiddenBoardState} from '../engine/board'
import {type Rng} from '../engine/rng'
import {type MineModel} from '../engine/seeders'
import {type Analysis, type AnalyzeOptions, analyze} from './analyze'
import {chooseRandom, flagAllObvious, makeRandomDecision, superchordOnce, type Rule} from './classicRules'

export type AgentId = 'random' | 'strategic' | 'solver'

export interface AgentInfo {
    id: AgentId
    name: string
    description: string
    /** TickRepeater period / initial delay from the original, in ms. */
    intervalMs: number
    initialDelayMs: number
}

export const AGENTS: Record<AgentId, AgentInfo> = {
    random: {
        id: 'random', name: 'Random',
        description: 'Baseline: opens a random hidden cell (baseline_agents.RandomAgent).',
        intervalMs: 1000, initialDelayMs: 2000,
    },
    strategic: {
        id: 'strategic', name: 'Strategic (classic)',
        description: 'The original rules agent: flag obvious mines, else open around satisfied numbers. Never guesses.',
        intervalMs: 400, initialDelayMs: 1000,
    },
    solver: {
        id: 'solver', name: 'Solver',
        description: 'Optimized rules: frontier propagation, pair/subset deductions, exact probabilities, safest guess.',
        intervalMs: 150, initialDelayMs: 300,
    },
}

export interface AgentContext {
    mineModel: MineModel
    totalMines: number
    rng: Rng
    /** Extra solver options (rule tiers, search budget). */
    options?: Partial<AnalyzeOptions>
}

export interface AgentStep {
    actions: Action[]
    /** Which rule produced the actions. */
    rule: string
    analysis?: Analysis
    /** Probability that the step's guess hits a mine (0 when the step is certain). */
    risk: number
}

const CLASSIC_RULES: [string, Rule][] = [
    ['flag_all_obvious', flagAllObvious],
    ['superchord_once', superchordOnce],
    ['make_random_decision', makeRandomDecision],
]

export function agentStep(id: AgentId, state: HiddenBoardState, ctx: AgentContext): AgentStep {
    switch (id) {
        case 'random': {
            const actions = chooseRandom(state, ctx.rng)
            return {actions, rule: 'choose_random', risk: NaN}
        }
        case 'strategic': {
            for (const [name, rule] of CLASSIC_RULES) {
                const actions = rule(state, ctx.rng)
                if (actions.length) return {actions, rule: name, risk: 0}
            }
            return {actions: [], rule: 'none', risk: 0}
        }
        case 'solver': {
            const analysis = analyze(state, {...ctx.options, mineModel: ctx.mineModel, totalMines: ctx.totalMines, random: ctx.rng})
            return {...solverActions(state, analysis), analysis}
        }
    }
}

export function solverActions(state: HiddenBoardState, analysis: Analysis): {actions: Action[], rule: string, risk: number} {
    const actions: Action[] = []
    for (const c of analysis.mines) actions.push(Action.flag(c))
    for (const c of analysis.safe) {
        if (state.flags[c]) actions.push(Action.flag(c)) // remove a wrong flag first
        actions.push(Action.select(c))
    }
    if (actions.length) return {actions, rule: analysis.stats.rule, risk: 0}
    if (analysis.guess >= 0) return {actions: [Action.select(analysis.guess)], rule: 'guess', risk: analysis.guessProbability}
    return {actions: [], rule: 'none', risk: 0}
}
