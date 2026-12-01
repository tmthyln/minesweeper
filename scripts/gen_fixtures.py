"""
Generate parity fixtures from the original deepminesweeper Python code.

Drives the real SquareBoard (with a headless SquareGrid: same select/toggle_flag/refill
methods, no pygame surface) and the real rules from rules_agents.py through random action
sequences, recording the board after every step and what each rule would do.

Run with the deepminesweeper venv (see `npm run fixtures`):
    ../deepminesweeper/venv/bin/python scripts/gen_fixtures.py test/fixtures/parity.json

Layouts are emitted row-major (index = y * width + x) to match the TypeScript port.
"""
import json
import os
import random
import sys
import types

import numpy as np

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..', 'deepminesweeper'))
sys.path.insert(0, ROOT)
os.chdir(ROOT)  # the package reads resources relative to its repo

from minesweeper.board import HiddenBoardState  # noqa: E402
from minesweeper.boards import SquareBoard, SquareGrid  # noqa: E402
from minesweeper.agents import rules_agents  # noqa: E402


def headless_grid(width, height):
    grid = object.__new__(SquareGrid)
    grid._size = (width, height)
    grid._changelist = []
    grid.flags = np.zeros((width, height), dtype=bool)
    grid.open = np.zeros((width, height), dtype=bool)
    grid._proximity = np.zeros((width, height), dtype=np.int8)
    return grid


def flat(arr):
    """(width, height) array -> row-major list."""
    return [int(v) for v in np.asarray(arr).T.flatten()]


def prox_str(arr):
    return ''.join('*' if v < 0 else str(int(v)) for v in np.asarray(arr).T.flatten())


def bits(arr):
    return ''.join(str(int(v)) for v in np.asarray(arr).T.flatten())


def idx(pos, width):
    x, y = int(pos[0]), int(pos[1])
    return y * width + x


def hidden_state(board):
    masked = board.proximity_matrix.copy()
    masked[~board.open_layout] = 0
    return HiddenBoardState(
        openable_layout=~board.open_layout & ~board.flag_layout,
        flag_layout=board.flag_layout.copy(),
        proximity_matrix=masked)


def try_rule(rule, state, width):
    try:
        return [[a.type.name.lower(), idx(a.pos, width)] for a in rule(state)]
    except Exception as e:  # record crashes in the original too
        return {'error': f'{type(e).__name__}: {e}'}


def scenario(rng, width, height, density, steps, forgiveness, first):
    mines = np.array([[rng.random() < density for _ in range(height)] for _ in range(width)])
    config = types.SimpleNamespace(forgiveness=forgiveness)
    grid = headless_grid(width, height)
    board = SquareBoard(grid, lambda size: mines.copy(), config)

    record = {
        'width': width, 'height': height, 'forgiveness': forgiveness,
        'mines': bits(mines), 'steps': [],
    }

    for step in range(steps):
        r = rng.random()
        pos = (rng.randrange(width), rng.randrange(height))
        p = idx(pos, width)
        state = hidden_state(board)
        if step == 0 and first:
            action = ['first_select', p]
            board.first_select(pos)
        elif r < 0.35:
            # prefer safe hidden cells so games progress
            safe = np.argwhere(~board.mine_layout & ~board.open_layout)
            if len(safe) and rng.random() < 0.85:
                pos = tuple(safe[rng.randrange(len(safe))])
                p = idx(pos, width)
            action = ['select', p]
            board.select(pos)
        elif r < 0.5:
            mines_hidden = np.argwhere(board.mine_layout & ~board.open_layout)
            if len(mines_hidden) and rng.random() < 0.7:
                pos = tuple(mines_hidden[rng.randrange(len(mines_hidden))])
                p = idx(pos, width)
            action = ['flag', p]
            board.toggle_flag(pos)
        elif r < 0.65:
            opened = np.argwhere(board.open_layout)
            if len(opened):
                pos = tuple(opened[rng.randrange(len(opened))])
                p = idx(pos, width)
            action = ['chord', p]
            board.chord(pos)
        elif r < 0.72:
            action = ['superchord', -1]
            board.superchord()
        else:
            # play the strategic agent's rules for a step
            acts = rules_agents.flag_all_obvious(state)
            if not acts:
                acts = rules_agents.superchord_once(state)
            action = ['agent', [[a.type.name.lower(), idx(a.pos, width)] for a in acts]]
            for a in acts:
                if a.type.name == 'FLAG':
                    board.toggle_flag(a.pos)
                else:
                    board.select(a.pos)

        after = hidden_state(board)
        record['steps'].append({
            'action': action,
            'open': bits(board.open_layout),
            'flags': bits(board.flag_layout),
            'proximity': prox_str(board.proximity_matrix),
            'completed': bool(board.completed),
            'failed': bool(board.failed),
            'open_cells': int(board.open_cells),
            'open_mines': int(board.open_mines),
            'rules': {
                'flag_all_obvious': try_rule(rules_agents.flag_all_obvious, after, width),
                'superchord_once': try_rule(rules_agents.superchord_once, after, width),
            },
        })
    return record


def main(out_path):
    rng = random.Random(20261130)
    shapes = [(5, 5), (8, 6), (9, 9), (16, 16), (30, 16), (40, 23), (3, 17), (1, 7)]
    scenarios = []
    for k in range(40):
        width, height = shapes[k % len(shapes)]
        density = rng.choice([0.08, 0.12, 0.15, 0.2, 0.25])
        scenarios.append(scenario(rng, width, height, density,
                                  steps=rng.randrange(15, 45),
                                  forgiveness=rng.choice([0, 0, 0, 1, 3]),
                                  first=rng.random() < 0.6))
    out_path = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', out_path) \
        if not os.path.isabs(out_path) else out_path
    with open(out_path, 'w') as f:
        json.dump({'generator': 'scripts/gen_fixtures.py', 'scenarios': scenarios}, f, separators=(',', ':'))
    errors = sum(1 for s in scenarios for st in s['steps'] for v in st['rules'].values() if isinstance(v, dict))
    print(f'wrote {len(scenarios)} scenarios to {out_path} ({errors} rule evaluations raised in Python)')


if __name__ == '__main__':
    main(sys.argv[1] if len(sys.argv) > 1 else 'test/fixtures/parity.json')
