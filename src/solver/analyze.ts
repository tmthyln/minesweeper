/**
 * Optimized rules-based solver (Phase 3).
 *
 * The original strategic agent (rules_agents.py) ran two whole-board convolution rules per
 * tick and left three rules as stubs. This module implements the full rule chain for the
 * browser, working only on the frontier and on typed arrays:
 *
 *  1. trivial rule  — flag_all_obvious + superchord_once, as a work-queue propagation over the
 *                     frontier instead of whole-board convolutions;
 *  2. pair rule     — disjoint_flagging_rule / handle_adjoints (stubs in the original): for two
 *                     overlapping numbers, bound the mines in the overlap and settle the
 *                     cells only one of them sees;
 *  3. probabilities — make_random_decision (a stub in the original): exact mine probabilities
 *                     by enumerating each independent frontier component, with cells that see
 *                     the same numbers merged into one weighted variable, combined across
 *                     components under the board's mine model (fixed count or density). Over-
 *                     budget components fall back to a local estimate so latency stays bounded.
 *
 * Flags are not trusted by default: a human's wrong flag can't mislead hints or autoplay.
 */
import {type HiddenBoardState} from '../engine/board'
import {type MineModel} from '../engine/seeders'
import {topology} from '../engine/topology'

export interface AnalyzeOptions {
    mineModel: MineModel
    /** Mines on the board (shown by the mine counter); used with the count model. */
    totalMines?: number
    /** Treat flagged cells as known mines (the original rules did). Default false. */
    trustFlags?: boolean
    /**
     * Rule tiers: 'trivial' (the original agent's two rules), 'pair' (+ the pair rule) or
     * 'exact' (+ exact enumeration, the default). Lower tiers guess from local estimates.
     */
    level?: 'trivial' | 'pair' | 'exact'
    /** Deterministic rules only: no probabilities and no guess. */
    deterministicOnly?: boolean
    /** Compute the probability map even when deterministic rules already found moves. */
    probabilities?: boolean
    /** Search-node budget per frontier component before falling back to an estimate. */
    budget?: number
    /**
     * Breaks exact ties between equally good guesses at random (otherwise the lowest index,
     * i.e. the top-left-most cell, wins). Local only: not sent to the worker.
     */
    random?: () => number
}

export interface Analysis {
    /** Cells proven safe that are still hidden (may include flagged cells when flags are untrusted). */
    safe: number[]
    /** Cells proven to be mines that are not yet flagged. */
    mines: number[]
    /** Mine probability per cell; NaN for open cells. Null when only deterministic rules ran. */
    probability: Float64Array | null
    /** Lowest-risk hidden, unflagged cell to open when nothing is certain (-1 if none). */
    guess: number
    guessProbability: number
    stats: {
        frontier: number
        components: number
        exact: boolean
        nodes: number
        rule: 'trivial' | 'pair' | 'enumeration' | 'guess' | 'none'
        ms: number
    }
}

const UNKNOWN = 0, MINE = 1, SAFE = 2

export function analyze(state: HiddenBoardState, options: AnalyzeOptions): Analysis {
    const t0 = now()
    const result = run(state, options)
    if (result === null) {
        // Trusted flags contradicted the numbers; redo without them.
        const retry = run(state, {...options, trustFlags: false})!
        retry.stats.ms = now() - t0
        return retry
    }
    result.stats.ms = now() - t0
    return result
}

function run(state: HiddenBoardState, opts: AnalyzeOptions): Analysis | null {
    const {width, height, openable, flags, proximity} = state
    const topo = topology(width, height, state.shape)
    const {start, adj, size} = topo

    // --- knowledge ---------------------------------------------------------------------
    const known = new Uint8Array(size)
    const isNumber = new Uint8Array(size) // open, non-mine cells: the constraints
    for (let i = 0; i < size; i++) {
        const isOpen = !openable[i] && !flags[i]
        if (isOpen) {
            if (proximity[i] < 0) known[i] = MINE
            else {
                known[i] = SAFE
                isNumber[i] = 1
            }
        } else if (flags[i] && opts.trustFlags) known[i] = MINE
    }
    const opened = new Uint8Array(size) // open on the real board (not merely deduced safe)
    for (let i = 0; i < size; i++) opened[i] = !openable[i] && !flags[i] ? 1 : 0

    // --- 1. trivial rule (work queue) ---------------------------------------------------
    const inQueue = new Uint8Array(size)
    const queue: number[] = []
    const push = (c: number) => {
        if (isNumber[c] && !inQueue[c]) {
            inQueue[c] = 1
            queue.push(c)
        }
    }
    let contradiction = false
    const mark = (cell: number, what: number) => {
        if (known[cell] !== UNKNOWN) {
            if (known[cell] !== what) contradiction = true
            return
        }
        known[cell] = what
        for (let k = start[cell]; k < start[cell + 1]; k++) push(adj[k])
    }
    const unknownOf = (c: number, out: number[]): number => {
        out.length = 0
        let mines = 0
        for (let k = start[c]; k < start[c + 1]; k++) {
            const n = adj[k]
            if (known[n] === UNKNOWN) out.push(n)
            else if (known[n] === MINE) mines++
        }
        return proximity[c] - mines
    }

    const scratch: number[] = []
    const trivial = (): boolean => {
        let changed = false
        while (queue.length) {
            const c = queue.pop()!
            inQueue[c] = 0
            const rem = unknownOf(c, scratch)
            if (rem < 0 || rem > scratch.length) {
                contradiction = true
                return changed
            }
            if (scratch.length === 0) continue
            if (rem === 0 || rem === scratch.length) {
                const what = rem === 0 ? SAFE : MINE
                for (const n of scratch) mark(n, what)
                changed = true
            }
        }
        return changed
    }

    for (let i = 0; i < size; i++) if (isNumber[i]) push(i)
    trivial()
    if (contradiction) return opts.trustFlags ? null : emptyAnalysis()
    let rule: Analysis['stats']['rule'] = 'trivial'

    // --- 2. pair rule -------------------------------------------------------------------
    const level = opts.level ?? 'exact'
    if (level !== 'trivial') {
        const a: number[] = [], b: number[] = []
        // partners of a number: other numbers that share one of its hidden neighbours
        // (works for any cell shape; on squares these all lie within 2 cells)
        const stamp = new Int32Array(size)
        let epoch = 0
        const partners: number[] = []
        let progress = true
        let usedPair = false
        while (progress && !contradiction) {
            progress = false
            for (let c = 0; c < size && !contradiction; c++) {
                if (!isNumber[c]) continue
                let ra = unknownOf(c, a)
                if (a.length === 0) continue
                partners.length = 0
                stamp[c] = ++epoch
                for (const u of a) {
                    for (let k = start[u]; k < start[u + 1]; k++) {
                        const d = adj[k]
                        if (isNumber[d] && stamp[d] !== epoch) {
                            stamp[d] = epoch
                            partners.push(d)
                        }
                    }
                }
                partners.sort((p, q) => p - q)
                for (const d of partners) {
                    const rb = unknownOf(d, b)
                    if (b.length === 0) continue
                    if (pairRule(a, ra, b, rb, mark)) {
                        progress = usedPair = true
                        trivial()
                        if (contradiction) break
                        // a's unknowns changed; refresh before trying more partners
                        ra = unknownOf(c, a)
                        if (a.length === 0) break
                    }
                }
            }
        }
        if (contradiction) return opts.trustFlags ? null : emptyAnalysis()
        if (usedPair) rule = 'pair'
    }

    const {safe, mines} = collect(state, known, opened)
    const base: Analysis = {
        safe, mines, probability: null, guess: -1, guessProbability: NaN,
        stats: {frontier: 0, components: 0, exact: true, nodes: 0, rule, ms: 0},
    }
    const settled = safe.length > 0 || mines.length > 0
    if ((settled && !opts.probabilities) || opts.deterministicOnly) {
        if (!safe.length && !mines.length) base.stats.rule = 'none'
        return base
    }

    // --- 3. probabilities (budget 0 = local estimates only) -------------------------------
    return enumerate(state, level === 'exact' ? opts : {...opts, budget: 0}, known, isNumber, opened, base)
}

/**
 * For numbers A and B with unknown neighbour sets SA, SB needing ra, rb more mines: the overlap
 * holds between max(0, ra-|SA\SB|, rb-|SB\SA|) and min(|SA∩SB|, ra, rb) mines, which bounds the
 * mines in each exclusive part; parts forced to 0 are safe, parts forced full are mines.
 */
function pairRule(a: number[], ra: number, b: number[], rb: number, mark: (c: number, w: number) => void): boolean {
    let both = 0
    for (const x of a) if (b.includes(x)) both++
    if (both === 0) return false
    const onlyA = a.length - both, onlyB = b.length - both
    if (onlyA === 0 && onlyB === 0) return false
    const lo = Math.max(0, ra - onlyA, rb - onlyB)
    const hi = Math.min(both, ra, rb)
    if (lo > hi) return false
    let changed = false
    const settle = (own: number[], other: number[], r: number, only: number) => {
        if (only === 0) return
        const maxOwn = r - lo, minOwn = r - hi
        if (maxOwn === 0 || minOwn === only) {
            const what = maxOwn === 0 ? SAFE : MINE
            for (const x of own) if (!other.includes(x)) mark(x, what)
            changed = true
        }
    }
    settle([...a], [...b], ra, onlyA)
    settle([...b], [...a], rb, onlyB)
    return changed
}

function collect(state: HiddenBoardState, known: Uint8Array, opened: Uint8Array) {
    const safe: number[] = [], mines: number[] = []
    for (let i = 0; i < known.length; i++) {
        if (opened[i]) continue
        if (known[i] === SAFE) safe.push(i)
        else if (known[i] === MINE && !state.flags[i]) mines.push(i)
    }
    return {safe, mines}
}

/** Inconsistent board (only possible with wrong information): no conclusions. */
function emptyAnalysis(): Analysis {
    return {
        safe: [], mines: [], probability: null, guess: -1, guessProbability: NaN,
        stats: {frontier: 0, components: 0, exact: false, nodes: 0, rule: 'none', ms: 0},
    }
}

// ======================================================================================
// Enumeration
// ======================================================================================

interface Component {
    /** groups of cells that see exactly the same numbers */
    groups: number[][]
    /** per number: group indices it sees */
    constraints: {need: number, groups: number[]}[]
    /** maximum mines = number of cells */
    cells: number
    exact: boolean
    /** weight of solutions by mine count k (normalized to sum 1 when exact) */
    count: Float64Array
    /** expected mines per group for each k: groupMines[k * G + g] (same normalization) */
    groupMines: Float64Array
    /** per k, per group: was some solution with m < size / m > 0 seen? for exact certainty */
    notFull: Uint8Array
    notEmpty: Uint8Array
    /** fallback probability per group when not exact */
    estimate?: Float64Array
    /** final mine probability per group (set by combine*) */
    prob?: Float64Array
}

function enumerate(
    state: HiddenBoardState, opts: AnalyzeOptions, known: Uint8Array, isNumber: Uint8Array,
    opened: Uint8Array, base: Analysis,
): Analysis {
    const {width, height, flags} = state
    const topo = topology(width, height, state.shape)
    const {start, adj, size} = topo
    const budget = opts.budget ?? 200_000

    // remaining mines and live numbers
    const need = new Int16Array(size)
    const live: number[] = []
    for (let c = 0; c < size; c++) {
        if (!isNumber[c]) continue
        let mines = 0, unk = 0
        for (let k = start[c]; k < start[c + 1]; k++) {
            const n = adj[k]
            if (known[n] === MINE) mines++
            else if (known[n] === UNKNOWN) unk++
        }
        if (unk > 0) {
            need[c] = state.proximity[c] - mines
            live.push(c)
        }
    }

    // frontier cells, grouped by the exact set of live numbers they touch
    const groupOf = new Int32Array(size).fill(-1)
    const groupKeys = new Map<string, number>()
    const groupCells: number[][] = []
    const groupNumbers: number[][] = []
    const isLive = new Uint8Array(size)
    for (const c of live) isLive[c] = 1
    for (let i = 0; i < size; i++) {
        if (known[i] !== UNKNOWN) continue
        const nums: number[] = []
        for (let k = start[i]; k < start[i + 1]; k++) if (isLive[adj[k]]) nums.push(adj[k])
        if (!nums.length) continue
        nums.sort((p, q) => p - q)
        const key = nums.join(',')
        let g = groupKeys.get(key)
        if (g === undefined) {
            g = groupCells.length
            groupKeys.set(key, g)
            groupCells.push([])
            groupNumbers.push(nums)
        }
        groupCells[g].push(i)
        groupOf[i] = g
    }

    // components: union groups that share a number
    const parent = groupCells.map((_, g) => g)
    const find = (g: number): number => {
        while (parent[g] !== g) g = parent[g] = parent[parent[g]]
        return g
    }
    const firstGroupOfNumber = new Map<number, number>()
    groupNumbers.forEach((nums, g) => {
        for (const c of nums) {
            const h = firstGroupOfNumber.get(c)
            if (h === undefined) firstGroupOfNumber.set(c, g)
            else parent[find(g)] = find(h)
        }
    })
    const compIndex = new Map<number, number>()
    const compGroups: number[][] = []
    groupCells.forEach((_, g) => {
        const r = find(g)
        let ci = compIndex.get(r)
        if (ci === undefined) {
            ci = compGroups.length
            compIndex.set(r, ci)
            compGroups.push([])
        }
        compGroups[ci].push(g)
    })

    let nodes = 0
    let exact = true
    const components: Component[] = compGroups.map(gs => {
        const local = new Map<number, number>()
        gs.forEach((g, li) => local.set(g, li))
        const nums = new Set<number>()
        for (const g of gs) for (const c of groupNumbers[g]) nums.add(c)
        const constraints = [...nums].map(c => ({
            need: need[c],
            groups: gs.filter(g => groupNumbers[g].includes(c)).map(g => local.get(g)!),
        }))
        const comp = solveComponent(gs.map(g => groupCells[g]), constraints, budget)
        nodes += comp.nodes
        if (!comp.component.exact) exact = false
        return comp.component
    })

    // ---- combine ------------------------------------------------------------------------
    let unconstrained = 0
    let knownMines = 0
    for (let i = 0; i < size; i++) {
        if (known[i] === UNKNOWN && groupOf[i] < 0) unconstrained++
        else if (known[i] === MINE) knownMines++
    }
    // Flagged-but-untrusted cells are unknown, so they count toward `unconstrained`/groups already.

    const probability = new Float64Array(size).fill(NaN)
    const certainSafe: number[] = [], certainMine: number[] = []
    let pUnconstrained: number

    const model = opts.mineModel
    const total = opts.totalMines
    if (model.kind === 'count' && total !== undefined) {
        const M = total - knownMines
        pUnconstrained = combineCount(components, M, unconstrained, certainSafe, certainMine)
    } else {
        const p = model.kind === 'density' ? model.probability : (total ?? 0) / size
        pUnconstrained = combineDensity(components, p, certainSafe, certainMine)
    }

    for (const comp of components) {
        const pg = comp.estimate ?? comp.prob!
        comp.groups.forEach((cells, g) => {
            for (const cell of cells) probability[cell] = pg[g]
        })
    }
    for (let i = 0; i < size; i++) {
        if (known[i] === UNKNOWN && groupOf[i] < 0) probability[i] = pUnconstrained
        else if (known[i] === MINE) probability[i] = 1
        else if (known[i] === SAFE && !opened[i]) probability[i] = 0
    }

    // certainty from the global mine count for unconstrained cells
    if (unconstrained > 0 && (pUnconstrained === 0 || pUnconstrained === 1)) {
        for (let i = 0; i < size; i++) {
            if (known[i] === UNKNOWN && groupOf[i] < 0) (pUnconstrained === 0 ? certainSafe : certainMine).push(i)
        }
    }

    base.probability = probability
    base.stats.frontier = groupCells.reduce((s, c) => s + c.length, 0)
    base.stats.components = components.length
    base.stats.exact = exact
    base.stats.nodes = nodes
    for (const c of certainSafe) probability[c] = 0
    for (const c of certainMine) probability[c] = 1
    const extraMines = certainMine.filter(c => !flags[c])
    if (certainSafe.length || extraMines.length) {
        if (!base.safe.length && !base.mines.length) base.stats.rule = 'enumeration'
        base.safe = [...base.safe, ...certainSafe].sort((p, q) => p - q)
        base.mines = [...base.mines, ...extraMines].sort((p, q) => p - q)
    }
    if (base.safe.length || base.mines.length) return base

    // ---- guess: lowest probability, then fewest hidden neighbours (likelier to cascade) ---
    let best = -1, bestP = Infinity, bestTie = Infinity, ties = 0
    const random = opts.random
    for (let i = 0; i < size; i++) {
        if (opened[i] || flags[i] || known[i] === MINE) continue
        const p = probability[i]
        if (Number.isNaN(p)) continue
        let hiddenAround = 0
        for (let k = start[i]; k < start[i + 1]; k++) if (!opened[adj[k]]) hiddenAround++
        // frontier cells reveal information about existing numbers; slight preference
        const tie = hiddenAround + (groupOf[i] >= 0 ? -0.5 : 0)
        if (p < bestP - 1e-9 || (Math.abs(p - bestP) <= 1e-9 && tie < bestTie)) {
            best = i
            bestP = p
            bestTie = tie
            ties = 1
        } else if (random && Math.abs(p - bestP) <= 1e-9 && tie === bestTie && random() * ++ties < 1) {
            best = i // reservoir sampling: each tied cell is equally likely
        }
    }
    base.guess = best
    base.guessProbability = bestP
    base.stats.rule = best >= 0 ? 'guess' : 'none'
    return base
}

/**
 * Backtracking over groups. Assigning m mines to a group of size s multiplies the weight by
 * C(s, m). Tracks, per total mine count k, the weighted solution count and expected mines per
 * group, plus whether each group was ever not-full / not-empty (for exact certainty).
 */
function solveComponent(
    groups: number[][], constraints: {need: number, groups: number[]}[], budget: number,
): {component: Component, nodes: number} {
    const G = groups.length
    const sizes = groups.map(g => g.length)
    const cells = sizes.reduce((s, n) => s + n, 0)
    const K = cells + 1
    const count = new Float64Array(K)
    const groupMines = new Float64Array(K * G)
    const notFull = new Uint8Array(K * G)
    const notEmpty = new Uint8Array(K * G)

    // order groups so each next group shares numbers with earlier ones (tight pruning)
    const consOf: number[][] = groups.map(() => [])
    constraints.forEach((c, ci) => { for (const g of c.groups) consOf[g].push(ci) })
    const order: number[] = []
    const placed = new Uint8Array(G)
    const score = new Float64Array(G)
    for (let step = 0; step < G; step++) {
        let pick = -1
        for (let g = 0; g < G; g++) {
            if (placed[g]) continue
            if (pick < 0 || score[g] > score[pick] || (score[g] === score[pick] && consOf[g].length > consOf[pick].length)) pick = g
        }
        placed[pick] = 1
        order.push(pick)
        for (const ci of consOf[pick]) for (const g of constraints[ci].groups) if (!placed[g]) score[g] += 1
    }

    const assigned = new Int32Array(constraints.length) // mines placed so far
    const open = new Int32Array(constraints.length) // cells still unassigned
    constraints.forEach((c, ci) => { for (const g of c.groups) open[ci] += sizes[g] })
    const m = new Int32Array(G)
    const binom = binomialRows(Math.max(8, ...sizes))

    let nodes = 0
    let aborted = false
    const dfs = (depth: number, mines: number, weight: number) => {
        if (aborted) return
        if (++nodes > budget) {
            aborted = true
            return
        }
        if (depth === G) {
            count[mines] += weight
            const row = mines * G
            for (let g = 0; g < G; g++) {
                groupMines[row + g] += weight * m[g]
                if (m[g] < sizes[g]) notFull[row + g] = 1
                if (m[g] > 0) notEmpty[row + g] = 1
            }
            return
        }
        const g = order[depth]
        const s = sizes[g]
        const cs = consOf[g]
        // feasible range of m for this group given every constraint it touches
        let lo = 0, hi = s
        for (const ci of cs) {
            const rest = open[ci] - s
            const needed = constraints[ci].need - assigned[ci]
            lo = Math.max(lo, needed - rest)
            hi = Math.min(hi, needed)
        }
        if (lo > hi) return
        for (const ci of cs) open[ci] -= s
        for (let x = lo; x <= hi; x++) {
            for (const ci of cs) assigned[ci] += x
            m[g] = x
            dfs(depth + 1, mines + x, weight * binom[s][x])
            for (const ci of cs) assigned[ci] -= x
            if (aborted) break
        }
        for (const ci of cs) open[ci] += s
        m[g] = 0
    }
    dfs(0, 0, 1)

    const component: Component = {
        groups, constraints, cells, exact: !aborted, count, groupMines, notFull, notEmpty,
    }
    if (aborted) {
        // Local estimate: each group's chance is the largest need/unknown ratio among its numbers.
        const est = new Float64Array(G)
        for (let g = 0; g < G; g++) {
            let p = 0
            for (const ci of consOf[g]) {
                let unk = 0
                for (const h of constraints[ci].groups) unk += sizes[h]
                p = Math.max(p, constraints[ci].need / unk)
            }
            est[g] = p
        }
        component.estimate = est
    } else {
        // normalize so products across components stay in range
        let z = 0
        for (let k = 0; k < K; k++) z += count[k]
        if (z > 0) {
            for (let k = 0; k < K; k++) count[k] /= z
            for (let i = 0; i < groupMines.length; i++) groupMines[i] /= z
        }
    }
    return {component, nodes}
}

/**
 * Independent-cell prior with mine probability p: a component solution with k mines weighs
 * (p/(1-p))^k. Writes per-group probabilities into comp.groupMines[0..G) and returns p for
 * unconstrained cells.
 */
function combineDensity(components: Component[], p: number, certainSafe: number[], certainMine: number[]): number {
    const pc = Math.min(Math.max(p, 1e-9), 1 - 1e-9)
    const logRatio = Math.log(pc / (1 - pc))
    for (const comp of components) {
        if (comp.estimate) continue
        const G = comp.groups.length
        const K = comp.cells + 1
        let maxLog = -Infinity
        for (let k = 0; k < K; k++) if (comp.count[k] > 0) maxLog = Math.max(maxLog, k * logRatio)
        const w = new Float64Array(K)
        let z = 0
        for (let k = 0; k < K; k++) {
            if (comp.count[k] > 0) {
                w[k] = Math.exp(k * logRatio - maxLog)
                z += w[k] * comp.count[k]
            }
        }
        const feasible = (k: number) => comp.count[k] > 0
        finishComponent(comp, G, K, w, z, feasible, certainSafe, certainMine)
    }
    return p
}

/**
 * Fixed total: with M mines left among the unknown cells and U unconstrained cells, a frontier
 * total of t mines weighs C(U, M - t). Components are coupled only through t, so each one's
 * weights come from the convolution of the others' distributions.
 */
function combineCount(
    components: Component[], M: number, U: number, certainSafe: number[], certainMine: number[],
): number {
    const exactComps = components.filter(c => !c.estimate)
    // approximate components contribute their expected mines as a point mass
    let approxMines = 0
    for (const c of components) {
        if (!c.estimate) continue
        c.groups.forEach((cells, g) => { approxMines += cells.length * c.estimate![g] })
    }
    const Madj = Math.max(0, Math.round(M - approxMines))

    const logC = (n: number, k: number) => (k < 0 || k > n ? -Infinity : logFact(n) - logFact(k) - logFact(n - k))
    // dists normalized; feasibility tracked as booleans to keep certainty exact
    const dists = exactComps.map(c => c.count)
    const feas = exactComps.map(c => Uint8Array.from(c.count, v => (v > 0 ? 1 : 0)))

    const conv = (a: Float64Array, b: Float64Array) => {
        const out = new Float64Array(a.length + b.length - 1)
        for (let i = 0; i < a.length; i++) if (a[i]) for (let j = 0; j < b.length; j++) out[i + j] += a[i] * b[j]
        return out
    }
    const convB = (a: Uint8Array, b: Uint8Array) => {
        const out = new Uint8Array(a.length + b.length - 1)
        for (let i = 0; i < a.length; i++) if (a[i]) for (let j = 0; j < b.length; j++) if (b[j]) out[i + j] = 1
        return out
    }
    const n = exactComps.length
    const pre: Float64Array[] = [Float64Array.of(1)]
    const preB: Uint8Array[] = [Uint8Array.of(1)]
    for (let i = 0; i < n; i++) {
        pre.push(conv(pre[i], dists[i]))
        preB.push(convB(preB[i], feas[i]))
    }
    const suf: Float64Array[] = new Array<Float64Array>(n + 1)
    const sufB: Uint8Array[] = new Array<Uint8Array>(n + 1)
    suf[n] = Float64Array.of(1)
    sufB[n] = Uint8Array.of(1)
    for (let i = n - 1; i >= 0; i--) {
        suf[i] = conv(dists[i], suf[i + 1])
        sufB[i] = convB(feas[i], sufB[i + 1])
    }
    const all = pre[n]
    const allB = preB[n]

    // W(t) = C(U, Madj - t), scaled by its max over the support
    const T = all.length
    const logW = new Float64Array(T).map((_, t) => logC(U, Madj - t))
    let maxLogW = -Infinity
    for (let t = 0; t < T; t++) if (all[t] > 0) maxLogW = Math.max(maxLogW, logW[t])
    if (!Number.isFinite(maxLogW)) {
        // inconsistent mine count (e.g. untrusted assumptions); fall back to density
        const p = U > 0 ? Math.min(1, Math.max(0, Madj / Math.max(1, U))) : 0
        return combineDensity(components, p || 0.15, certainSafe, certainMine)
    }
    const W = Float64Array.from(logW, l => (Number.isFinite(l) ? Math.exp(l - maxLogW) : 0))
    const WB = Uint8Array.from(logW, l => (Number.isFinite(l) ? 1 : 0))

    let Z = 0, unconstrainedMines = 0
    let minLeft = Infinity, maxLeft = -Infinity
    for (let t = 0; t < T; t++) {
        if (allB[t] && WB[t]) {
            minLeft = Math.min(minLeft, Madj - t)
            maxLeft = Math.max(maxLeft, Madj - t)
        }
        if (!all[t] || !W[t]) continue
        Z += all[t] * W[t]
        unconstrainedMines += all[t] * W[t] * (Madj - t)
    }

    exactComps.forEach((comp, i) => {
        const others = conv(pre[i], suf[i + 1])
        const othersB = convB(preB[i], sufB[i + 1])
        const K = comp.cells + 1
        const w = new Float64Array(K)
        const fe = new Uint8Array(K)
        for (let k = 0; k < K; k++) {
            let s = 0
            for (let j = 0; j < others.length; j++) {
                if (k + j < T) s += others[j] * W[k + j]
                if (othersB[j] && k + j < T && WB[k + j]) fe[k] = 1
            }
            w[k] = s
        }
        finishComponent(comp, comp.groups.length, K, w, Z, k => fe[k] === 1 && comp.count[k] > 0, certainSafe, certainMine)
    })

    if (U === 0) return 0
    if (minLeft === 0 && maxLeft === 0) return 0
    if (minLeft === U && maxLeft === U) return 1
    return Z > 0 ? unconstrainedMines / Z / U : Madj / U
}

/** Turn per-k weights into group probabilities (stored in groupMines[0..G)) and certainties. */
function finishComponent(
    comp: Component, G: number, K: number, w: Float64Array, z: number, feasible: (k: number) => boolean,
    certainSafe: number[], certainMine: number[],
): void {
    const prob = new Float64Array(G)
    for (let g = 0; g < G; g++) {
        let e = 0
        let everNotFull = false, everNotEmpty = false
        for (let k = 0; k < K; k++) {
            if (!feasible(k)) continue
            e += w[k] * comp.groupMines[k * G + g]
            if (comp.notFull[k * G + g]) everNotFull = true
            if (comp.notEmpty[k * G + g]) everNotEmpty = true
        }
        prob[g] = z > 0 ? e / z / comp.groups[g].length : 0
        if (!everNotEmpty) {
            prob[g] = 0
            certainSafe.push(...comp.groups[g])
        } else if (!everNotFull) {
            prob[g] = 1
            certainMine.push(...comp.groups[g])
        }
        prob[g] = Math.min(1, Math.max(0, prob[g]))
    }
    comp.prob = prob
}

// ---------------------------------------------------------------- math helpers

const logFactCache: number[] = [0]
function logFact(n: number): number {
    for (let i = logFactCache.length; i <= n; i++) logFactCache[i] = logFactCache[i - 1] + Math.log(i)
    return logFactCache[n]
}

function binomialRows(n: number): number[][] {
    const rows: number[][] = [[1]]
    for (let i = 1; i <= n; i++) {
        const row = [1]
        for (let k = 1; k < i; k++) row.push(rows[i - 1][k - 1] + rows[i - 1][k])
        row.push(1)
        rows.push(row)
    }
    return rows
}

function now(): number {
    return typeof performance !== 'undefined' ? performance.now() : Date.now()
}
