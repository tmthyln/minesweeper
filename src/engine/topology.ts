/**
 * Square-grid adjacency, precomputed once per board size. Cells are flat row-major indices
 * (index = y * width + x). Neighbour order matches SquareBoard._adjacents in boards.py:
 * (x+1,y) (x+1,y+1) (x,y+1) (x-1,y+1) (x-1,y) (x-1,y-1) (x,y-1) (x+1,y-1).
 */
const OFFSETS: ReadonlyArray<readonly [number, number]> = [
    [1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0], [-1, -1], [0, -1], [1, -1],
]

export class Topology {
    readonly size: number
    /** CSR adjacency: neighbours of i are adj[start[i] .. start[i+1]). */
    readonly start: Int32Array
    readonly adj: Int32Array

    constructor(readonly width: number, readonly height: number) {
        this.size = width * height
        this.start = new Int32Array(this.size + 1)
        const adj: number[] = []
        for (let i = 0; i < this.size; i++) {
            this.start[i] = adj.length
            const x = i % width
            const y = (i - x) / width
            for (const [dx, dy] of OFFSETS) {
                const nx = x + dx, ny = y + dy
                if (nx >= 0 && nx < width && ny >= 0 && ny < height) adj.push(ny * width + nx)
            }
        }
        this.start[this.size] = adj.length
        this.adj = Int32Array.from(adj)
    }

    neighbors(i: number): Int32Array {
        return this.adj.subarray(this.start[i], this.start[i + 1])
    }

    degree(i: number): number {
        return this.start[i + 1] - this.start[i]
    }

    xy(i: number): [number, number] {
        const x = i % this.width
        return [x, (i - x) / this.width]
    }

    index(x: number, y: number): number {
        return y * this.width + x
    }

    inBounds(x: number, y: number): boolean {
        return x >= 0 && x < this.width && y >= 0 && y < this.height
    }

    /**
     * board.neighbors()/SquareBoard.add_neighbors(): convolve with the 3x3 ring kernel, then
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

export function topology(width: number, height: number): Topology {
    const key = `${width}x${height}`
    let t = cache.get(key)
    if (!t) {
        t = new Topology(width, height)
        if (cache.size > 16) cache.clear()
        cache.set(key, t)
    }
    return t
}
