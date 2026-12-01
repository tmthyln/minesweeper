/**
 * Port of minesweeper/seeders.py. A seeder produces a mine layout for a board size.
 * Layouts are row-major: index = y * width + x.
 */
import {type Rng, shuffle} from './rng'

/** How mines are placed; also tells the solver what prior to use. */
export type MineModel =
    | {kind: 'density', probability: number}
    | {kind: 'count', mines: number}

export type Seeder = (width: number, height: number, rng: Rng) => Uint8Array

/** uniform_random(mine_prob): each cell independently holds a mine with probability `mineProb`. */
export function uniformRandom(mineProb: number): Seeder {
    return (width, height, rng) => {
        const out = new Uint8Array(width * height)
        // numpy: np.random.uniform(0., 1., size) <= mine_prob
        for (let i = 0; i < out.length; i++) out[i] = rng() <= mineProb ? 1 : 0
        return out
    }
}

/** number_mines(num_mines): exactly min(num_mines, sites) mines, uniformly placed. */
export function numberMines(numMines: number): Seeder {
    return (width, height, rng) => {
        const sites = width * height
        const out = new Uint8Array(sites)
        out.fill(1, 0, Math.min(Math.max(0, numMines), sites))
        shuffle(out, rng)
        return out
    }
}

/**
 * percent_mines(mine_percent). The Python version computed `int(mine_percent * mine_percent)`
 * mines (always 0 for valid percents); this uses the evidently intended `percent * sites`.
 */
export function percentMines(minePercent: number): Seeder {
    if (!(minePercent >= 0 && minePercent <= 1)) throw new RangeError(`Not a valid percent: ${minePercent}`)
    return (width, height, rng) => numberMines(Math.floor(minePercent * width * height))(width, height, rng)
}

export function seederFor(model: MineModel): Seeder {
    return model.kind === 'density' ? uniformRandom(model.probability) : numberMines(model.mines)
}
