/**
 * Phase 1 parity: replay action sequences recorded from the original Python code
 * (scripts/gen_fixtures.py drives deepminesweeper's SquareBoard and rules_agents.py) and check
 * the TypeScript port reaches the same board after every step and its rules propose exactly
 * the same actions, in the same order.
 */
import {describe, expect, it} from 'vitest'
import {SquareBoard} from '../src/engine/board'
import {flagAllObvious, superchordOnce} from '../src/solver/classicRules'
import raw from './fixtures/parity.json'

interface Step {
    action: [string, number | [string, number][]]
    open: string
    flags: string
    proximity: string
    completed: boolean
    failed: boolean
    open_cells: number
    open_mines: number
    rules: Record<'flag_all_obvious' | 'superchord_once', [string, number][]>
}

interface Scenario {
    width: number
    height: number
    forgiveness: number
    mines: string
    steps: Step[]
}

const fixtures = raw as unknown as {scenarios: Scenario[]}

const bits = (a: ArrayLike<number>) => Array.from(a, v => (v ? '1' : '0')).join('')
const prox = (a: Int8Array) => Array.from(a, v => (v < 0 ? '*' : String(v))).join('')

describe('parity with deepminesweeper (Python)', () => {
    it('has fixtures', () => {
        expect(fixtures.scenarios.length).toBeGreaterThan(0)
    })

    fixtures.scenarios.forEach((sc, n) => {
        it(`scenario ${n}: ${sc.width}x${sc.height}, ${sc.steps.length} steps, forgiveness ${sc.forgiveness}`, () => {
            const mines = Uint8Array.from(sc.mines, c => Number(c))
            const board = new SquareBoard(sc.width, sc.height, mines, {forgiveness: sc.forgiveness})

            sc.steps.forEach((step, k) => {
                const [kind, arg] = step.action
                switch (kind) {
                    case 'first_select': board.firstSelect(arg as number); break
                    case 'select': board.select(arg as number); break
                    case 'flag': board.toggleFlag(arg as number); break
                    case 'chord': board.chord(arg as number); break
                    case 'superchord': board.superchord(); break
                    case 'agent':
                        for (const [t, p] of arg as [string, number][]) {
                            if (t === 'flag') board.toggleFlag(p)
                            else board.select(p)
                        }
                        break
                    default: throw new Error(`unknown action ${kind}`)
                }
                const where = `step ${k} (${kind})`
                expect(prox(board.proximity), where).toBe(step.proximity)
                expect(bits(board.open), where).toBe(step.open)
                expect(bits(board.flags), where).toBe(step.flags)
                expect(board.openCells, where).toBe(step.open_cells)
                expect(board.openMines, where).toBe(step.open_mines)
                expect(board.completed, where).toBe(step.completed)
                expect(board.failed, where).toBe(step.failed)

                const state = board.hiddenState()
                const asPairs = (acts: ReturnType<typeof flagAllObvious>) =>
                    acts.map(a => [a.type, 'pos' in a ? a.pos : -1])
                expect(asPairs(flagAllObvious(state)), where).toEqual(step.rules.flag_all_obvious)
                expect(asPairs(superchordOnce(state)), where).toEqual(step.rules.superchord_once)
            })
        })
    })
})
