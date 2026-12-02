/**
 * Port of minesweeper/agents/rules_agents.py, rule for rule. Each rule maps a hidden board
 * state to a list of actions; whole-board convolutions are kept as in the original so the
 * output (including order: numpy argwhere order, i.e. x-major) matches the Python exactly.
 * The optimized versions live in rules.ts.
 */
import {Action} from '../engine/actions'
import {type HiddenBoardState} from '../engine/board'
import {type Rng} from '../engine/rng'
import {topology} from '../engine/topology'

export type Rule = (state: HiddenBoardState, rng: Rng) => Action[]

/**
 * np.argwhere over a (width, height)-shaped array visits x-major; mirror that order on square
 * boards (hex boards have no Python original, so they use plain cell order).
 */
function argwhere(state: HiddenBoardState, pred: (i: number) => boolean): number[] {
    const out: number[] = []
    if (state.shape === 'hex') {
        for (let i = 0; i < state.openable.length; i++) if (pred(i)) out.push(i)
        return out
    }
    for (let x = 0; x < state.width; x++) {
        for (let y = 0; y < state.height; y++) {
            const i = y * state.width + x
            if (pred(i)) out.push(i)
        }
    }
    return out
}

export function superchordOnce(state: HiddenBoardState): Action[] {
    const topo = topology(state.width, state.height, state.shape)
    const {openable, flags, proximity} = state
    const knownNeighbors = topo.addNeighbors(flags)
    const satisfied = new Uint8Array(topo.size)
    for (let i = 0; i < topo.size; i++) {
        const isOpen = !openable[i] && !flags[i]
        satisfied[i] = isOpen && knownNeighbors[i] === proximity[i] ? 1 : 0
    }
    const around = topo.addNeighbors(satisfied)
    return argwhere(state, i => around[i] > 0 && openable[i] === 1).map(Action.select)
}

export function flagAllObvious(state: HiddenBoardState): Action[] {
    const topo = topology(state.width, state.height, state.shape)
    const {openable, flags, proximity} = state
    const hidden = new Uint8Array(topo.size)
    for (let i = 0; i < topo.size; i++) hidden[i] = openable[i] | flags[i]
    const available = topo.addNeighbors(hidden)
    const complete = new Uint8Array(topo.size)
    for (let i = 0; i < topo.size; i++) complete[i] = available[i] === proximity[i] ? 1 : 0
    const around = topo.addNeighbors(complete)
    return argwhere(state, i => around[i] > 0 && !flags[i] && openable[i] === 1).map(Action.flag)
}

/** Stub in the original (builds an empty hypergraph); see rules.ts for the implementation. */
export function disjointFlaggingRule(_state: HiddenBoardState): Action[] {
    return []
}

/** Stub in the original; see rules.ts. */
export function handleAdjoints(_state: HiddenBoardState): Action[] {
    return []
}

/** Stub in the original ("open single, highest probability cell"); see probability.ts. */
export function makeRandomDecision(_state: HiddenBoardState): Action[] {
    return []
}

/** choose_random: open a uniformly random openable cell (disabled in the original agent). */
export function chooseRandom(state: HiddenBoardState, rng: Rng): Action[] {
    const cells = argwhere(state, i => state.openable[i] === 1)
    if (cells.length === 0) return []
    return [Action.select(cells[Math.floor(rng() * cells.length)])]
}
