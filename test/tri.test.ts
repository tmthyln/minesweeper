/**
 * Triangular boards: alternating up/down triangles with 12 neighbours each. Adjacency, layout,
 * the safe first click, and config/share-link plumbing.
 */
import {describe, expect, it} from 'vitest'
import {decodeShare, encodeShare, statsKey} from '../src/composables/useGame'
import {SquareBoard} from '../src/engine/board'
import {Game} from '../src/engine/game'
import {cellCount, clampConfig, describeConfig, presetConfig, PRESETS, TRI_SIZES} from '../src/engine/presets'
import {maxDegree, topology} from '../src/engine/topology'

/** Corners of triangle (x, y) on a lattice where a triangle is 2 units wide and 1 row tall. */
function corners(x: number, y: number): string[] {
    return (x + y) % 2 === 0
        ? [`${x + 1},${y}`, `${x},${y + 1}`, `${x + 2},${y + 1}`]
        : [`${x},${y}`, `${x + 2},${y}`, `${x + 1},${y + 1}`]
}

describe('triangle topology', () => {
    const W = 9, H = 6
    const t = topology(W, H, 'tri')

    it('is a width x height grid in reading order, alternating up and down', () => {
        expect(t.size).toBe(W * H)
        expect(t.rows).toBe(H)
        expect(t.cols2).toBe(W + 1)
        expect(t.up(0)).toBe(true)
        expect(t.up(1)).toBe(false)
        expect(t.up(W)).toBe(false) // (0, 1): x + y is odd
        expect(t.cellAt(3, 2)).toBe(2 * W + 3)
    })

    it('links exactly the triangles that share a corner', () => {
        for (let i = 0; i < t.size; i++) {
            const x = i % W, y = Math.floor(i / W)
            const mine = new Set(corners(x, y))
            const expected: number[] = []
            for (let j = 0; j < t.size; j++) {
                if (j === i) continue
                if (corners(j % W, Math.floor(j / W)).some(c => mine.has(c))) expected.push(j)
            }
            expect([...t.neighbors(i)].sort((a, b) => a - b), `cell ${i}`).toEqual(expected)
        }
    })

    it('gives interior cells 12 neighbours, three of them across an edge', () => {
        const centre = 3 * W + 4
        expect(t.degree(centre)).toBe(12)
        expect(maxDegree('tri')).toBe(12)
        const edges = (i: number, j: number) => {
            const a = corners(i % W, Math.floor(i / W)), b = new Set(corners(j % W, Math.floor(j / W)))
            return a.filter(c => b.has(c)).length === 2
        }
        expect([...t.neighbors(centre)].filter(n => edges(centre, n))).toHaveLength(3)
        // corners of the board touch few cells
        expect(t.degree(0)).toBe(5) // 2 beside it, 3 below its base
        // adjacency is symmetric
        for (let i = 0; i < t.size; i++) for (const n of t.neighbors(i)) expect([...t.neighbors(n)]).toContain(i)
    })
})

describe('triangle board', () => {
    it('counts mines over all twelve neighbours', () => {
        const t = topology(7, 5, 'tri')
        const centre = 2 * 7 + 3
        const mines = new Uint8Array(t.size)
        for (const n of t.neighbors(centre)) mines[n] = 1
        const board = new SquareBoard(7, 5, mines, {shape: 'tri'})
        expect(board.proximity[centre]).toBe(12)
        expect(board.hiddenState().shape).toBe('tri')
    })

    it('clears the clicked cell and its twelve neighbours on the first click, keeping the count', () => {
        const config = presetConfig('expert', 'tri')
        for (let seed = 1; seed <= 30; seed++) {
            const game = new Game(config, seed)
            expect(game.board.size).toBe(cellCount(config))
            const pos = 6 * config.width + 20
            game.firstSelect(pos)
            expect(game.board.mineCount).toBe(107)
            expect(game.board.proximity[pos]).toBe(0)
            for (const n of game.board.topo.neighbors(pos)) expect(game.board.mines[n]).toBe(0)
        }
    })
})

describe('triangle config', () => {
    it('sizes presets by width and height', () => {
        for (const id of ['beginner', 'intermediate', 'expert', 'classic'] as const) {
            const c = presetConfig(id, 'tri')
            expect(c).toMatchObject({shape: 'tri', ...TRI_SIZES[id]})
            expect(cellCount(c)).toBe(c.width * c.height)
        }
        expect(describeConfig(presetConfig('expert', 'tri'))).toBe('Triangles 39 × 12 · 107 mines')
    })

    it('round-trips through share links and keeps its own stats', () => {
        const config = presetConfig('intermediate', 'tri')
        expect(decodeShare(`#g=${encodeShare(config, 7)}`)).toEqual({config, seed: 7})
        expect(statsKey('intermediate', config)).toBe('intermediate tri')
    })

    it('limits mines to what the triangle first click leaves room for', () => {
        const c = clampConfig({...PRESETS.beginner.config, shape: 'tri', width: 4, height: 4, mineModel: {kind: 'count', mines: 50}})
        expect(c.mineModel).toEqual({kind: 'count', mines: 16 - 13})
    })
})
