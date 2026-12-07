/**
 * Port of the Game state machine in minesweeper/game.py, minus pygame:
 * new_game -> (first_select ->) playing -> game_end -> new_game.
 *
 * Input handling (which button flags vs. opens, double-click chording, superchord modes) is
 * the UI's job; it turns pointer/keyboard events into Actions and calls `apply`, exactly as
 * game.py's `_playing` loop gathered user and agent actions each tick and processed them.
 */
import {type Action} from './actions'
import {SquareBoard} from './board'
import {mulberry32, randomSeed} from './rng'
import {type MineModel, seederFor} from './seeders'
import {type Shape, topology} from './topology'

export type SuperchordMode = 'none' | 'auto' | 'keyup'

export interface GameConfig {
    width: number
    height: number
    /** Cell shape; absent means square (the original game, and links made before hex boards). */
    shape?: Shape
    /** Hex boards: rings around the centre cell (width = height = 2 * radius + 1). */
    radius?: number
    mineModel: MineModel
    /** config.good_first_select: the first click clears its neighbourhood (3x3 on squares). */
    goodFirstSelect: boolean
    /** config.forgiveness: opened mines allowed before the game is lost. */
    forgiveness: number
    /** config.click_to_flag: primary button flags and secondary opens (the original default). */
    clickToFlag: boolean
    /** config.superchord: never, after every user action, or on any key release. */
    superchord: SuperchordMode
    /** config.double_click_time (ms): a second primary click on the same cell chords. */
    doubleClickTime: number
}

export type Phase = 'first_select' | 'playing' | 'won' | 'lost'

export type Source = 'user' | 'agent'

export interface AppliedAction {
    action: Action
    source: Source
    at: number
}

export class Game {
    readonly board: SquareBoard
    readonly seed: number
    phase: Phase
    surrendered = false
    startedAt: number | null = null
    endedAt: number | null = null
    readonly log: AppliedAction[] = []
    /** Bumped on every change so views can cheaply notice updates. */
    version = 0

    /** Control settings (clickToFlag, superchord, doubleClickTime) may change mid-game. */
    config: GameConfig

    constructor(config: GameConfig, seed: number = randomSeed()) {
        this.config = config
        this.seed = seed >>> 0
        const cells = topology(config.width, config.height, config.shape).size
        const mines = seederFor(config.mineModel)(cells, mulberry32(this.seed))
        this.board = new SquareBoard(config.width, config.height, mines, {forgiveness: config.forgiveness, shape: config.shape})
        this.phase = config.goodFirstSelect ? 'first_select' : 'playing'
    }

    get over(): boolean {
        return this.phase === 'won' || this.phase === 'lost'
    }

    /** Seconds elapsed (the timer starts with the first action that changes the board). */
    elapsed(now = Date.now()): number {
        if (this.startedAt === null) return 0
        return ((this.endedAt ?? now) - this.startedAt) / 1000
    }

    /** _first_select: any click on the board performs the safe first select. */
    firstSelect(pos: number, source: Source = 'user'): void {
        if (this.phase !== 'first_select') return
        // Fixed-count boards keep their count; density boards behave like the original.
        this.board.firstSelect(pos, this.config.mineModel.kind === 'count' ? mulberry32(this.seed ^ 0x51f15e) : undefined)
        this.phase = 'playing'
        this.record({type: 'select', pos}, source)
        this.checkEnd()
    }

    /**
     * _playing: process one tick's worth of actions. A surrender anywhere ends the game without
     * processing the rest; otherwise all actions run in order and the end condition is checked
     * once afterwards. Returns whether anything was processed.
     */
    apply(actions: readonly Action[], source: Source = 'user'): boolean {
        if (this.phase !== 'playing' || actions.length === 0) return false
        const batch = [...actions]
        if (source === 'user' && this.config.superchord === 'auto') batch.push({type: 'superchord'})

        if (batch.some(a => a.type === 'surrender')) {
            this.surrendered = true
            this.record({type: 'surrender'}, source)
            this.finish('lost')
            return true
        }
        const {board} = this
        for (const a of batch) {
            switch (a.type) {
                case 'select': board.select(a.pos); break
                case 'flag': board.toggleFlag(a.pos); break
                case 'chord': board.chord(a.pos); break
                case 'superchord': board.superchord(); break
            }
            this.record(a, source)
        }
        this.checkEnd()
        return true
    }

    private record(action: Action, source: Source): void {
        const at = Date.now()
        if (this.startedAt === null && action.type !== 'surrender') this.startedAt = at
        this.log.push({action, source, at})
        this.version++
    }

    private checkEnd(): void {
        if (this.board.failed) this.finish('lost')
        else if (this.board.completed) this.finish('won')
    }

    private finish(phase: 'won' | 'lost'): void {
        this.phase = phase
        this.endedAt = Date.now()
        this.startedAt ??= this.endedAt
        this.version++
    }
}
