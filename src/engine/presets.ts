import {type GameConfig} from './game'
import {hexCells, maxDegree, type Shape, SHAPES, type Topology} from './topology'

export type PresetId = 'beginner' | 'intermediate' | 'expert' | 'classic' | 'custom'

export interface Preset {
    id: PresetId
    name: string
    blurb: string
    config: GameConfig
}

const modern = {
    goodFirstSelect: true,
    forgiveness: 0,
    clickToFlag: false,
    superchord: 'none',
    doubleClickTime: 400,
} as const

export const PRESETS: Record<Exclude<PresetId, 'custom'>, Preset> = {
    beginner: {
        id: 'beginner', name: 'Beginner', blurb: '9 × 9 · 10 mines',
        config: {...modern, width: 9, height: 9, mineModel: {kind: 'count', mines: 10}},
    },
    intermediate: {
        id: 'intermediate', name: 'Intermediate', blurb: '16 × 16 · 40 mines',
        config: {...modern, width: 16, height: 16, mineModel: {kind: 'count', mines: 40}},
    },
    expert: {
        id: 'expert', name: 'Expert', blurb: '30 × 16 · 99 mines',
        config: {...modern, width: 30, height: 16, mineModel: {kind: 'count', mines: 99}},
    },
    /**
     * The deepminesweeper defaults: a 1280×780 window of 32 px cells above a 30 px status bar
     * (40 × 23 cells), uniform_random(0.2) mines, no safe first click, left-click flags and
     * right-click opens (click_to_flag), double-click chords.
     */
    classic: {
        id: 'classic', name: 'Classic', blurb: '40 × 23 · 20% density · original controls',
        config: {
            width: 40, height: 23, mineModel: {kind: 'density', probability: 0.2},
            goodFirstSelect: false, forgiveness: 0, clickToFlag: true, superchord: 'none', doubleClickTime: 400,
        },
    },
}

/**
 * Hexagonal versions of the presets: a hexagon of the given radius with about as many cells as
 * the square board, and mines set so the solver wins about as often as on the square board.
 */
export const HEX_SIZES: Record<Exclude<PresetId, 'custom'>, Pick<GameConfig, 'radius' | 'mineModel'>> = {
    beginner: {radius: 5, mineModel: {kind: 'count', mines: 14}}, // 91 cells
    intermediate: {radius: 9, mineModel: {kind: 'count', mines: 48}}, // 271 cells
    expert: {radius: 12, mineModel: {kind: 'count', mines: 104}}, // 469 cells
    classic: {radius: 17, mineModel: {kind: 'density', probability: 0.22}}, // 919 cells
}

/**
 * Triangle versions of the presets: about as many cells as the square board in a similar
 * outline (a triangle is half a cell wide and 0.87 of one tall), with mines set so the solver
 * wins about as often as on the square board (within ~3 points over 500 games).
 */
export const TRI_SIZES: Record<Exclude<PresetId, 'custom'>, Pick<GameConfig, 'width' | 'height' | 'mineModel'>> = {
    beginner: {width: 13, height: 7, mineModel: {kind: 'count', mines: 10}}, // 91 cells
    intermediate: {width: 22, height: 12, mineModel: {kind: 'count', mines: 43}}, // 264 cells
    expert: {width: 39, height: 12, mineModel: {kind: 'count', mines: 107}}, // 468 cells
    classic: {width: 53, height: 18, mineModel: {kind: 'density', probability: 0.21}}, // 954 cells
}

/** A preset's config for the chosen cell shape. */
export function presetConfig(id: Exclude<PresetId, 'custom'>, shape: Shape): GameConfig {
    const base = PRESETS[id].config
    if (shape === 'hex') return clampConfig({...base, ...HEX_SIZES[id], shape})
    if (shape === 'tri') return clampConfig({...base, ...TRI_SIZES[id], shape})
    return {...base, shape}
}

/** Number of cells on the board. */
export function cellCount(c: GameConfig): number {
    return c.shape === 'hex' ? hexCells(c.radius ?? 0) : c.width * c.height
}

export function describeConfig(c: GameConfig): string {
    const mines = c.mineModel.kind === 'count' ? `${c.mineModel.mines} mines` : `${Math.round(c.mineModel.probability * 100)}% density`
    if (c.shape === 'hex') return `Hex radius ${c.radius} · ${mines}`
    if (c.shape === 'tri') return `Triangles ${c.width} × ${c.height} · ${mines}`
    return `${c.width} × ${c.height} · ${mines}`
}

export const MAX_RADIUS = 25

/**
 * Valid config: sizes in range and enough room for the mines. Hex boards are sized by radius;
 * their width and height are derived (2R + 1). A radius kept on a square config is left alone,
 * so a custom board remembers both sizes when the shape is switched.
 */
export function clampConfig(c: GameConfig): GameConfig {
    const shape = c.shape && SHAPES.includes(c.shape) ? c.shape : 'square'
    let width: number, height: number, radius = c.radius, cells: number
    if (shape === 'hex') {
        radius = clamp(Math.round(c.radius ?? Math.min(c.width, c.height) / 2), 1, MAX_RADIUS)
        width = height = 2 * radius + 1
        cells = hexCells(radius)
    } else {
        width = clamp(Math.round(c.width), 2, 100)
        height = clamp(Math.round(c.height), 2, 100)
        cells = width * height
    }
    // the safe first click clears the clicked cell and its neighbours
    const cleared = c.goodFirstSelect ? 1 + maxDegree(shape) : 1
    const mineModel = c.mineModel.kind === 'count'
        ? {kind: 'count' as const, mines: clamp(Math.round(c.mineModel.mines), 1, Math.max(1, cells - cleared))}
        : {kind: 'density' as const, probability: clamp(c.mineModel.probability, 0.01, 0.9)}
    const out: GameConfig = {...c, width, height, shape, mineModel, forgiveness: clamp(Math.round(c.forgiveness), 0, 99)}
    if (radius !== undefined) out.radius = radius
    return out
}

function clamp(v: number, lo: number, hi: number): number {
    return Math.min(hi, Math.max(lo, Number.isFinite(v) ? v : lo))
}

/** A cell's name for hints and screen readers: "column 3, row 5" (hex rows count cells from the left). */
export function cellName(topo: Topology, i: number): string {
    const {row, column} = topo.label(i)
    return topo.shape === 'hex' ? `row ${row}, cell ${column}` : `column ${column}, row ${row}`
}
