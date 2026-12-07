import {type Action} from '../engine/actions'
import {type HiddenBoardState} from '../engine/board'
import {type GameConfig} from '../engine/game'
import {type MineModel} from '../engine/seeders'
import {type AgentId} from './agents'
import {type AnalyzeOptions} from './analyze'
import {type BenchSummary, type SimResult} from './simulate'

export type Request =
    | {id: number, type: 'step', agent: AgentId, state: HiddenBoardState, mineModel: MineModel, totalMines: number, seed: number, options?: WireOptions}
    | {id: number, type: 'analyze', state: HiddenBoardState, mineModel: MineModel, totalMines: number}
    | {id: number, type: 'bench', config: GameConfig, agent: AgentId, games: number, startSeed: number, options?: WireOptions}
    /** Plays seeds startSeed .. startSeed + games - 1 and returns every game's result. */
    | {id: number, type: 'sims', config: GameConfig, agent: AgentId, games: number, startSeed: number, options?: WireOptions}

export interface AnalysisSummary {
    safe: number[]
    mines: number[]
    probability: Float64Array | null
    guess: number
    guessProbability: number
    rule: string
    exact: boolean
    ms: number
}

export type Response =
    | {id: number, type: 'step', actions: Action[], rule: string, risk: number, analysis: AnalysisSummary | null}
    | {id: number, type: 'analyze', analysis: AnalysisSummary}
    | {id: number, type: 'bench-progress', done: number, summary: BenchSummary}
    | {id: number, type: 'bench-done', summary: BenchSummary}
    /** Results since the previous message, starting at game index `first` of the request. */
    | {id: number, type: 'sims-progress', first: number, results: SimResult[]}
    | {id: number, type: 'sims-done', first: number, results: SimResult[]}
    | {id: number, type: 'error', message: string}

/** Solver options that can cross the worker boundary (no functions). */
export type WireOptions = Partial<Omit<AnalyzeOptions, 'random'>>
