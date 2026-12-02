/**
 * Port of SquareBoard + SquareGrid (minesweeper/boards.py) onto typed arrays.
 *
 * The Python code split state between the board (mines, proximity) and the pygame grid
 * (open/flag arrays + drawing); here both live on the board and rendering is the UI's job.
 * Semantics, including the quirks listed below, match the original; test/parity.test.ts
 * replays fixtures produced by the Python code itself.
 *
 * Quirks kept for parity:
 *  - selecting a flagged cell is a no-op (grid.select sets open = ~flag);
 *  - the flood fill passes *through* flagged zero cells (they expand but stay closed);
 *  - chord counts opened mines (possible with forgiveness > 0) as flags;
 *  - superchord treats an opened mine as a satisfied number and opens around it;
 *  - `completed` is also true when the flags exactly match the mines.
 */
import {type Rng, shuffle} from './rng'
import {type Shape, type Topology, topology} from './topology'

export interface HiddenBoardState {
    width: number
    height: number
    /** Cell shape; absent means square (the original game). */
    shape?: Shape
    /** 1 where a cell is hidden and not flagged (board.py HiddenBoardState.openable_layout). */
    openable: Uint8Array
    flags: Uint8Array
    /** Proximity of open cells, 0 for cells that are not open (-1 for an opened mine). */
    proximity: Int8Array
}

export interface BoardOptions {
    /** Number of opened mines to allow before the game is failed (config.forgiveness). */
    forgiveness?: number
    /** Cell shape (default square). */
    shape?: Shape
}

export class SquareBoard {
    readonly topo: Topology
    readonly width: number
    readonly height: number
    readonly size: number
    readonly forgiveness: number

    mines: Uint8Array
    proximity: Int8Array
    readonly open: Uint8Array
    readonly flags: Uint8Array

    /** Running counters so the statistics are O(1) (the Python summed whole arrays). */
    private _openCells = 0
    private _openMines = 0
    private _flags = 0
    private _mines = 0

    /** First mine opened, if any (UI only). */
    exploded = -1

    constructor(width: number, height: number, mines: Uint8Array, options: BoardOptions = {}) {
        this.topo = topology(width, height, options.shape ?? 'square')
        if (mines.length !== this.topo.size) throw new RangeError('mine layout does not match board size')
        this.width = width
        this.height = height
        this.size = this.topo.size
        this.forgiveness = options.forgiveness ?? 0
        this.mines = mines
        this.proximity = this.topo.addNeighbors(mines)
        this.open = new Uint8Array(this.size)
        this.flags = new Uint8Array(this.size)
        this._mines = count(mines)
    }

    // ---------------------------------------------------------------- grid primitives

    /** SquareGrid.select: open = ~flag. */
    private gridSelect(i: number): void {
        if (this.flags[i] || this.open[i]) return
        this.open[i] = 1
        this._openCells++
        if (this.mines[i]) {
            this._openMines++
            if (this.exploded < 0) this.exploded = i
        }
    }

    /** SquareGrid.toggle_flag: flag = ~open & ~flag. */
    private gridToggleFlag(i: number): void {
        if (this.open[i]) return
        this.flags[i] ^= 1
        this._flags += this.flags[i] ? 1 : -1
    }

    // ---------------------------------------------------------------- actions

    /**
     * first_select: clear the mine at `pos` and its neighbours, recompute proximity, reset
     * open/flag state, then select. Guarantees an opening (a zero) at the first click.
     * With `relocate`, the cleared mines are moved elsewhere so the total stays the same.
     */
    firstSelect(pos: number, relocate?: Rng): void {
        const cleared = [pos, ...this.topo.neighbors(pos)]
        let removed = 0
        for (const c of cleared) {
            removed += this.mines[c]
            this.mines[c] = 0
        }
        if (relocate && removed) {
            // Keep the mine count: move the cleared mines to random cells outside the cleared area.
            // (The original simply deleted them; the Classic preset still does.)
            const spots: number[] = []
            for (let i = 0; i < this.size; i++) if (!this.mines[i] && !cleared.includes(i)) spots.push(i)
            shuffle(spots, relocate)
            for (let k = 0; k < Math.min(removed, spots.length); k++) this.mines[spots[k]] = 1
        }
        this._mines = count(this.mines)
        this.proximity = this.topo.addNeighbors(this.mines)
        this.open.fill(0)
        this.flags.fill(0)
        this._openCells = this._openMines = this._flags = 0
        this.exploded = -1
        this.select(pos)
    }

    /** select(pos, propagate): open a cell, flood-filling through zeros. Returns cells opened. */
    select(pos: number, propagate = true): number {
        const before = this._openCells
        if (propagate && this.proximity[pos] === 0) {
            // Equivalent to the Python deque BFS: each cell expands at most once, when it is a
            // zero that is not yet open (flagged zeros expand too but stay closed).
            const {start, adj} = this.topo
            const seen = new Uint8Array(this.size)
            const queue = new Int32Array(this.size)
            let head = 0, tail = 0
            queue[tail++] = pos
            seen[pos] = 1
            while (head < tail) {
                const c = queue[head++]
                if (this.proximity[c] === 0 && !this.open[c]) {
                    for (let k = start[c]; k < start[c + 1]; k++) {
                        const n = adj[k]
                        // A repeat visit in Python only re-selects a cell, which is idempotent.
                        if (!seen[n]) {
                            seen[n] = 1
                            queue[tail++] = n
                        }
                    }
                }
                this.gridSelect(c)
            }
        }
        this.gridSelect(pos)
        return this._openCells - before
    }

    toggleFlag(pos: number): void {
        this.gridToggleFlag(pos)
    }

    /** chord: if the flags (and opened mines) around an open number match it, open the rest. */
    chord(pos: number): number {
        if (!this.open[pos]) return 0
        let flagged = 0
        const ns = this.topo.neighbors(pos)
        for (const n of ns) if (this.flags[n] || (this.open[n] && this.mines[n])) flagged++
        if (flagged !== this.proximity[pos]) return 0
        let opened = 0
        for (const n of ns) opened += this.select(n)
        return opened
    }

    /** True if `chord(pos)` would do anything. */
    chordable(pos: number): boolean {
        if (!this.open[pos]) return false
        let flagged = 0, hidden = 0
        for (const n of this.topo.neighbors(pos)) {
            if (this.flags[n] || (this.open[n] && this.mines[n])) flagged++
            else if (!this.open[n]) hidden++
        }
        return hidden > 0 && flagged === this.proximity[pos]
    }

    /** superchord: repeatedly chord every satisfied open cell until nothing changes. */
    superchord(): number {
        const before = this._openCells
        const {topo, size} = this
        const known = new Uint8Array(size)
        const knownNeighbors = new Int8Array(size)
        const satisfied = new Uint8Array(size)
        const around = new Int8Array(size)
        for (;;) {
            const openCells = this._openCells
            for (let i = 0; i < size; i++) known[i] = this.flags[i] | (this.mines[i] & this.open[i])
            topo.addNeighbors(known, knownNeighbors)
            for (let i = 0; i < size; i++) satisfied[i] = knownNeighbors[i] === this.proximity[i] && this.open[i] ? 1 : 0
            topo.addNeighbors(satisfied, around)
            for (let i = 0; i < size; i++) if (around[i] > 0) this.select(i)
            if (openCells === this._openCells) break
        }
        return this._openCells - before
    }

    // ---------------------------------------------------------------- representations

    /** The board as an agent sees it (game.py builds this each tick). */
    hiddenState(): HiddenBoardState {
        const openable = new Uint8Array(this.size)
        const proximity = new Int8Array(this.size)
        for (let i = 0; i < this.size; i++) {
            openable[i] = !this.open[i] && !this.flags[i] ? 1 : 0
            proximity[i] = this.open[i] ? this.proximity[i] : 0
        }
        return {width: this.width, height: this.height, shape: this.topo.shape, openable, flags: this.flags.slice(), proximity}
    }

    // ---------------------------------------------------------------- statistics

    get flagCount(): number { return this._flags }
    get mineCount(): number { return this._mines }
    get openMines(): number { return this._openMines }
    get openCells(): number { return this._openCells }

    /** All non-mines open, or the flags exactly mark the mines. */
    get completed(): boolean {
        if (this._openCells - this._openMines === this.size - this._mines) return true
        if (this._flags !== this._mines) return false
        for (let i = 0; i < this.size; i++) if (this.flags[i] !== this.mines[i]) return false
        return true
    }

    get failed(): boolean {
        return this._openMines > this.forgiveness
    }
}

function count(a: Uint8Array): number {
    let n = 0
    for (let i = 0; i < a.length; i++) n += a[i]
    return n
}
