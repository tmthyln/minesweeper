/**
 * Board adjacency, precomputed once per board size and shape. Cells are flat indices in reading
 * order (row by row, left to right).
 *
 * Square: a width x height rectangle, index = y * width + x. Neighbour order matches
 * SquareBoard._adjacents in boards.py:
 * (x+1,y) (x+1,y+1) (x,y+1) (x-1,y+1) (x-1,y) (x-1,y-1) (x,y-1) (x+1,y-1).
 *
 * Hex: a hexagon of pointy-top cells with radius R (rings around the centre cell), so
 * width = height = 2R + 1 and there are 3R(R + 1) + 1 cells. Rows get shorter away from the
 * middle. Cells use axial coordinates (q, r) with |q|, |r|, |q + r| <= R; neighbours run
 * clockwise from the east: E, SE, SW, W, NW, NE.
 *
 * Triangle: a width x height grid of triangles, index = y * width + x, pointing up where x + y
 * is even and down where it is odd. Each triangle touches 12 others: 3 across its edges and 9
 * more at its corners (5 in the row its base faces, 4 beside it, 3 beyond its apex).
 *
 * For drawing, every cell also has a row and a column in half-cell units (`col2`): squares sit
 * at col2 = 2x, a hex row is indented half a cell per row away from the middle, and triangles
 * (each two half-cells wide) overlap their neighbours by half, so they sit at col2 = x.
 */
export type Shape = 'square' | 'hex' | 'tri'

export const SHAPES: readonly Shape[] = ['square', 'hex', 'tri']

const SQUARE: ReadonlyArray<readonly [number, number]> = [
    [1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0], [-1, -1], [0, -1], [1, -1],
]
const HEX_AXIAL: ReadonlyArray<readonly [number, number]> = [
    [1, 0], [0, 1], [-1, 1], [-1, 0], [0, -1], [1, -1],
]
/** Triangle neighbours as (dx, dy) for an up-pointing triangle; a down triangle mirrors dy. */
const TRI_UP: ReadonlyArray<readonly [number, number]> = [
    [1, 0], [2, 0], [2, 1], [1, 1], [0, 1], [-1, 1], [-2, 1], [-2, 0], [-1, 0], [-1, -1], [0, -1], [1, -1],
]

/** Largest number of neighbours a cell can have. */
export function maxDegree(shape: Shape): number {
    return shape === 'hex' ? 6 : shape === 'tri' ? 12 : 8
}

/** Triangles: does the cell at (x, y) point up? */
export function pointsUp(x: number, y: number): boolean {
    return (x + y) % 2 === 0
}

/** Cells in a hexagonal board of radius R. */
export function hexCells(radius: number): number {
    return 3 * radius * (radius + 1) + 1
}

export class Topology {
    readonly size: number
    /** CSR adjacency: neighbours of i are adj[start[i] .. start[i+1]). */
    readonly start: Int32Array
    readonly adj: Int32Array
    /** Drawing position: row, and column in half-cell units. */
    readonly row: Int32Array
    readonly col2: Int32Array
    /** Extent of the drawing grid: rows, and columns in half-cell units. */
    readonly rows: number
    readonly cols2: number
    /** Cell at (col2, row) of the drawing grid, -1 where there is none. */
    private readonly at: Int32Array

    readonly width: number
    readonly height: number
    readonly shape: Shape

    constructor(width: number, height: number, shape: Shape = 'square') {
        this.width = width
        this.height = height
        this.shape = shape
        const cells: [number, number][] = [] // (row, col2)
        const neighbors: number[][] = []
        if (shape === 'hex') {
            if (width !== height || width % 2 !== 1) throw new RangeError('a hex board is (2R+1) x (2R+1)')
            const R = (width - 1) / 2
            const id = new Map<string, number>()
            for (let r = -R; r <= R; r++) {
                for (let q = Math.max(-R, -R - r); q <= Math.min(R, R - r); q++) {
                    id.set(`${q},${r}`, cells.length)
                    cells.push([r + R, 2 * q + r + 2 * R])
                }
            }
            for (let r = -R; r <= R; r++) {
                for (let q = Math.max(-R, -R - r); q <= Math.min(R, R - r); q++) {
                    const ns: number[] = []
                    for (const [dq, dr] of HEX_AXIAL) {
                        const n = id.get(`${q + dq},${r + dr}`)
                        if (n !== undefined) ns.push(n)
                    }
                    neighbors.push(ns)
                }
            }
            this.rows = 2 * R + 1
            this.cols2 = 4 * R + 2
        } else if (shape === 'tri') {
            for (let y = 0; y < height; y++) {
                for (let x = 0; x < width; x++) {
                    cells.push([y, x])
                    const flip = pointsUp(x, y) ? 1 : -1
                    const ns: number[] = []
                    for (const [dx, dy] of TRI_UP) {
                        const nx = x + dx, ny = y + dy * flip
                        if (nx >= 0 && nx < width && ny >= 0 && ny < height) ns.push(ny * width + nx)
                    }
                    neighbors.push(ns)
                }
            }
            this.rows = height
            this.cols2 = width + 1
        } else {
            for (let y = 0; y < height; y++) {
                for (let x = 0; x < width; x++) {
                    cells.push([y, 2 * x])
                    const ns: number[] = []
                    for (const [dx, dy] of SQUARE) {
                        const nx = x + dx, ny = y + dy
                        if (nx >= 0 && nx < width && ny >= 0 && ny < height) ns.push(ny * width + nx)
                    }
                    neighbors.push(ns)
                }
            }
            this.rows = height
            this.cols2 = 2 * width
        }
        this.size = cells.length
        this.start = new Int32Array(this.size + 1)
        const adj: number[] = []
        neighbors.forEach((ns, i) => {
            this.start[i] = adj.length
            adj.push(...ns)
        })
        this.start[this.size] = adj.length
        this.adj = Int32Array.from(adj)
        this.row = Int32Array.from(cells, c => c[0])
        this.col2 = Int32Array.from(cells, c => c[1])
        this.at = new Int32Array(this.rows * this.cols2).fill(-1)
        cells.forEach(([r, c], i) => { this.at[r * this.cols2 + c] = i })
    }

    neighbors(i: number): Int32Array {
        return this.adj.subarray(this.start[i], this.start[i + 1])
    }

    degree(i: number): number {
        return this.start[i + 1] - this.start[i]
    }

    /** Cell whose drawing position is (col2, row), or -1. */
    cellAt(col2: number, row: number): number {
        if (row < 0 || row >= this.rows || col2 < 0 || col2 >= this.cols2) return -1
        return this.at[row * this.cols2 + col2]
    }

    /** Triangles: does cell i point up? */
    up(i: number): boolean {
        return pointsUp(i % this.width, Math.floor(i / this.width))
    }

    /** Square and triangle boards: index of (x, y). */
    index(x: number, y: number): number {
        return y * this.width + x
    }

    /** 1-based row and position within the row, for labels ("row 3, cell 5"). */
    label(i: number): {row: number, column: number} {
        const row = this.row[i]
        let first = i
        while (first > 0 && this.row[first - 1] === row) first--
        return {row: row + 1, column: i - first + 1}
    }

    /**
     * board.neighbors()/SquareBoard.add_neighbors(): convolve with the ring kernel (3x3 on squares), then
     * `n * (1 - m) - m`, i.e. the neighbour count for unset cells and -1 for set cells.
     */
    addNeighbors(layout: ArrayLike<number>, out = new Int8Array(this.size)): Int8Array {
        const {start, adj} = this
        for (let i = 0; i < this.size; i++) {
            if (layout[i]) {
                out[i] = -1
                continue
            }
            let n = 0
            for (let k = start[i]; k < start[i + 1]; k++) n += layout[adj[k]] ? 1 : 0
            out[i] = n
        }
        return out
    }
}

const cache = new Map<string, Topology>()

export function topology(width: number, height: number, shape: Shape = 'square'): Topology {
    const key = `${shape} ${width}x${height}`
    let t = cache.get(key)
    if (!t) {
        t = new Topology(width, height, shape)
        if (cache.size > 16) cache.clear()
        cache.set(key, t)
    }
    return t
}
