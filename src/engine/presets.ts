import {type GameConfig} from './game'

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

export function describeConfig(c: GameConfig): string {
    const mines = c.mineModel.kind === 'count' ? `${c.mineModel.mines} mines` : `${Math.round(c.mineModel.probability * 100)}% density`
    return `${c.width} × ${c.height} · ${mines}`
}

export function clampConfig(c: GameConfig): GameConfig {
    const width = clamp(Math.round(c.width), 2, 100)
    const height = clamp(Math.round(c.height), 2, 100)
    const mineModel = c.mineModel.kind === 'count'
        ? {kind: 'count' as const, mines: clamp(Math.round(c.mineModel.mines), 1, width * height - (c.goodFirstSelect ? 9 : 1))}
        : {kind: 'density' as const, probability: clamp(c.mineModel.probability, 0.01, 0.9)}
    return {...c, width, height, mineModel, forgiveness: clamp(Math.round(c.forgiveness), 0, 99)}
}

function clamp(v: number, lo: number, hi: number): number {
    return Math.min(hi, Math.max(lo, Number.isFinite(v) ? v : lo))
}
