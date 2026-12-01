/** Port of minesweeper/actions.py. Positions are flat row-major cell indices. */

export type Action =
    | {type: 'select', pos: number}
    | {type: 'flag', pos: number}
    | {type: 'chord', pos: number}
    | {type: 'superchord'}
    | {type: 'surrender'}

export const Action = {
    select: (pos: number): Action => ({type: 'select', pos}),
    flag: (pos: number): Action => ({type: 'flag', pos}),
    chord: (pos: number): Action => ({type: 'chord', pos}),
    superchord: (): Action => ({type: 'superchord'}),
    surrender: (): Action => ({type: 'surrender'}),
}

export function describeAction(a: Action, width: number): string {
    const at = (p: number) => `(${p % width}, ${Math.floor(p / width)})`
    switch (a.type) {
        case 'select': return `Select cell at ${at(a.pos)}`
        case 'flag': return `Flag cell at ${at(a.pos)}`
        case 'chord': return `Chord starting with cell at ${at(a.pos)}`
        case 'superchord': return 'Superchord the board'
        case 'surrender': return 'Surrender'
    }
}
