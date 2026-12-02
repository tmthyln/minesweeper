/**
 * Hexagonal boards: a hexagon of cells sized by radius. Adjacency, layout, the safe first click,
 * and config/share-link plumbing.
 */
import {describe, expect, it} from 'vitest'
import {decodeShare, encodeShare, statsKey} from '../src/composables/useGame'
import {SquareBoard} from '../src/engine/board'
import {Game} from '../src/engine/game'
import {cellCount, cellName, clampConfig, describeConfig, presetConfig, PRESETS} from '../src/engine/presets'
import {hexCells, topology} from '../src/engine/topology'

describe('hexagon topology', () => {
    const R = 3
    const t = topology(2 * R + 1, 2 * R + 1, 'hex')

    it('has 3R(R+1)+1 cells in rows that shrink away from the middle', () => {
        expect(t.size).toBe(hexCells(R))
        expect(t.size).toBe(37)
        const perRow = Array.from({length: t.rows}, (_, r) => t.row.filter(x => x === r).length)
        expect(perRow).toEqual([4, 5, 6, 7, 6, 5, 4])
    })

    it('is symmetric, with six distinct neighbours inside', () => {
        let interior = 0
        for (let i = 0; i < t.size; i++) {
            const ns = [...t.neighbors(i)]
            expect(new Set(ns).size).toBe(ns.length)
            expect(ns).not.toContain(i)
            for (const n of ns) expect([...t.neighbors(n)]).toContain(i)
            if (ns.length === 6) interior++
        }
        expect(interior).toBe(hexCells(R - 1)) // everything but the outer ring
    })

    it('gives corners three neighbours and other edge cells four', () => {
        const degrees = Array.from({length: t.size}, (_, i) => t.degree(i))
        expect(degrees.filter(d => d === 3)).toHaveLength(6)
        expect(degrees.filter(d => d === 4)).toHaveLength(6 * (R - 1))
    })

    it('places neighbours one step apart in the drawing grid', () => {
        for (let i = 0; i < t.size; i++) {
            for (const n of t.neighbors(i)) {
                const dr = Math.abs(t.row[n] - t.row[i]), dc = Math.abs(t.col2[n] - t.col2[i])
                expect(dr === 0 ? dc === 2 : dr === 1 && dc === 1).toBe(true)
            }
        }
        // the centre cell sits in the middle of the grid
        const centre = t.cellAt(2 * R, R)
        expect(t.degree(centre)).toBe(6)
        expect(t.label(centre)).toEqual({row: R + 1, column: R + 1})
    })

    it('needs a (2R+1)-square size', () => {
        expect(() => topology(6, 6, 'hex')).toThrow()
        expect(() => topology(7, 5, 'hex')).toThrow()
    })
})

describe('hex board', () => {
    it('counts mines over the six neighbours', () => {
        const t = topology(5, 5, 'hex')
        const centre = t.cellAt(4, 2)
        const mines = new Uint8Array(t.size)
        for (const n of t.neighbors(centre)) mines[n] = 1
        const board = new SquareBoard(5, 5, mines, {shape: 'hex'})
        expect(board.size).toBe(19)
        expect(board.proximity[centre]).toBe(6)
        expect(board.hiddenState().shape).toBe('hex')
    })

    it('clears the clicked cell and its six neighbours on the first click, keeping the count', () => {
        const config = presetConfig('expert', 'hex')
        for (let seed = 1; seed <= 30; seed++) {
            const game = new Game(config, seed)
            expect(game.board.size).toBe(cellCount(config))
            const pos = game.board.topo.cellAt(2 * 12, 12)
            game.firstSelect(pos)
            expect(game.board.mineCount).toBe(104)
            expect(game.board.proximity[pos]).toBe(0)
            for (const n of game.board.topo.neighbors(pos)) expect(game.board.mines[n]).toBe(0)
        }
    })

    it('names cells by row and position in the row', () => {
        const t = topology(5, 5, 'hex')
        expect(cellName(t, 0)).toBe('row 1, cell 1')
        expect(cellName(t, 3)).toBe('row 2, cell 1')
        expect(cellName(topology(4, 3), 5)).toBe('column 2, row 2')
    })
})

describe('shape in config', () => {
    it('sizes hex boards by radius', () => {
        const c = clampConfig({...PRESETS.intermediate.config, shape: 'hex', radius: 4})
        expect(c).toMatchObject({width: 9, height: 9, radius: 4})
        expect(cellCount(c)).toBe(61)
        expect(describeConfig(c)).toBe('Hex radius 4 · 40 mines')
        // a missing radius comes from the width and height
        expect(clampConfig({...PRESETS.intermediate.config, shape: 'hex'}).radius).toBe(8)
    })

    it('defaults to square for configs without a shape (old links and history)', () => {
        const old = {...clampConfig(PRESETS.beginner.config)}
        delete old.shape
        expect(clampConfig(old).shape).toBe('square')
        const link = btoa(JSON.stringify({c: old, s: 42})).replace(/=+$/, '')
        expect(decodeShare(`#g=${link}`)?.config.shape).toBe('square')
    })

    it('round-trips hex through share links', () => {
        const config = presetConfig('intermediate', 'hex')
        const back = decodeShare(`#g=${encodeShare(config, 7)}`)
        expect(back).toEqual({config, seed: 7})
    })

    it('keeps hex stats and labels apart from square', () => {
        const hex = presetConfig('expert', 'hex')
        expect(statsKey('expert', hex)).toBe('expert hex')
        expect(statsKey('expert', PRESETS.expert.config)).toBe('expert')
        expect(describeConfig(hex)).toBe('Hex radius 12 · 104 mines')
    })

    it('limits mines to what the hex first click leaves room for', () => {
        const c = clampConfig({...PRESETS.beginner.config, shape: 'hex', radius: 1, mineModel: {kind: 'count', mines: 50}})
        expect(c.mineModel).toEqual({kind: 'count', mines: 1})
    })
})
