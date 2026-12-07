# Minesweeper

Minesweeper for the web, with hints, live mine odds and solvers you can watch play.
Served at **https://minesweeper.timothylin.me** by Cloudflare Workers (static assets).

A port of [deepminesweeper](https://github.com/tmthyln/deepminesweeper) (Python/pygame)
to TypeScript + Vue, built in three phases:

1. **Parity.** The game engine (`SquareBoard`, seeders, actions, the game state machine)
   and the agents (`random`, `strategic`) were reimplemented on typed arrays.
   `test/parity.test.ts` replays 40 recorded scenarios (1,225 steps) produced by the
   *original Python code* (`scripts/gen_fixtures.py`). After every step it checks that the
   board and the rules' proposed actions are identical. The **Classic** difficulty keeps the
   original defaults: a 40 × 23 board at 20% density, left-click flags, right-click opens,
   double-click chords, no safe first click, and a click after the game ends starts a new one.
2. **Human play.** Standard difficulties, a safe first click (on fixed-count boards the mines
   are moved rather than deleted), click-a-number chording, middle-click/both-button chords,
   long-press flagging and a flag-mode toggle on touch, full keyboard play, timer and mine
   counter, per-difficulty stats with best time and streaks, replays and shareable board
   links, game history with JSON export (the web version of `save_board`), and light/dark themes.
3. **Solver for the browser.** The rules agent now runs in a Web Worker with frontier-only
   propagation instead of whole-board convolutions. The rules that were stubs in the original
   are implemented: `disjoint_flagging_rule`/`handle_adjoints` became the pair rule, and
   `make_random_decision` became exact mine probabilities by enumerating frontier components
   with cells that see the same numbers merged, combined under the board's mine model, with
   a bounded search budget. It powers hints, the odds overlay, autoplay and the Solver lab
   benchmark.

**Hexagonal boards.** The Square / Hex switch turns every difficulty into a hexagon of
hexagonal cells (six neighbours, numbers 0–6), sized by radius: the rings of cells around the
centre cell, 3R(R + 1) + 1 cells in all. Each hex difficulty has about as many cells as its square
version, with mines set so the solver wins about as often (400–600 games each):

| Difficulty   | Hex board            | Solver wins (hex) | Solver wins (square) |
|--------------|----------------------|-------------------|----------------------|
| Beginner     | radius 5, 14 mines   | 97%               | 97%                  |
| Intermediate | radius 9, 48 mines   | 91%               | 91%                  |
| Expert       | radius 12, 104 mines | 46%               | 49%                  |
| Classic      | radius 17, 22%       | 25%               | 26%                  |

At the same density, hex boards are noticeably easier for the solver than square ones.

**Triangular boards.** The Triangle switch fills the same rectangle-like outline with
alternating up and down triangles. Each touches 12 others, 3 across its edges and 9 at its
corners, so numbers run 0–12. Boards are sized by width and height in triangles, and the mine
counts are calibrated the same way (500 games each, same seeds for both shapes):

| Difficulty   | Triangle board       | Solver wins (triangles) | Solver wins (square) |
|--------------|----------------------|-------------------------|----------------------|
| Beginner     | 13 × 7, 10 mines     | 97%                     | 95%                  |
| Intermediate | 22 × 12, 43 mines    | 89%                     | 90%                  |
| Expert       | 39 × 12, 107 mines   | 50%                     | 50%                  |
| Classic      | 53 × 18, 21%         | 28%                     | 30%                  |

With 12 overlapping neighbourhoods the exact solver stays fast: the slowest step across these
runs was 16 ms.

The PyTorch `deep` agent isn't ported: in the original it was an untrained stub that returned no actions.

## Solver results

`BENCH=1 npx vitest run test/bench.test.ts --silent=false` (300 games each, Node 24).
The first click lands on a random cell away from the edge, and the safe first click clears a 3 × 3 area.

| Board        | Original rules (stops when stuck) | + guessing | + pair rule | + exact odds |
|--------------|-----------------------|------------|-------------|--------------|
| Beginner     | 63.0% won, 37.0% stuck | 84.0%     | 96.3%       | **96.7%**    |
| Intermediate | 29.3% won, 70.7% stuck | 50.0%     | 86.7%       | **90.3%**    |
| Expert       | 0.3% won, 99.7% stuck  | 2.7%      | 33.0%       | **46.7%**    |
| Classic      | 0.0% won, 82.3% stuck  | 3.7%      | 24.0%       | **30.7%**    |

The full solver averages 0.04–0.3 ms per move (5 ms worst case on Expert). On a 100 × 100 board the
frontier propagation runs about 4× faster than the original convolution rules.
`test/solver.test.ts` checks that certainties are never wrong (150 games) and that
probabilities match brute-force enumeration to 1e-9 under both mine models.

## Density sweeps

The Solver lab's **Density sweep** plays the chosen agents and rule tiers across a range of mine
densities (or a list of mine counts) on the current board, in a pool of Web Workers, one per
core. Every agent plays the same seeds at each point, so the comparison is paired. It charts the
win rate with 95% Wilson intervals, the share of the board cleared, and guesses per game, and
exports CSV or JSON (the JSON includes each game's outcome). Results last until the page is
reloaded; saving them waits on persistent storage (#6).

For large runs, the same sweep runs headlessly on worker threads:

```bash
npm run sweep -- --preset expert --from 0.1 --to 0.25 --step 0.01 --games 1000 --out runs/expert
npm run sweep -- --preset beginner --shape hex --mines 8,10,12,14,16 --agents pair,exact
```

## Development

```bash
npm install
npm run dev          # Vite + @cloudflare/vite-plugin on http://localhost:5173
npm test             # vitest (parity, solver, win-rate floors)
npm run lint
npm run typecheck
npm run build
npm run deploy       # wrangler deploy (production, minesweeper.timothylin.me)
npm run fixtures     # regenerate test/fixtures/parity.json from ../deepminesweeper
npm run sweep -- ...  # headless density sweep; options in scripts/sweep.ts
```

## Layout

```
src/engine/     board, seeders, actions, game state machine, presets (Phase 1),
                topology.ts (cell lists and adjacency for square, hexagon and triangle boards)
src/solver/     classicRules.ts (Phase 1 port), analyze.ts (Phase 3 solver),
                agents.ts, simulate.ts, sweep.ts (density sweeps), worker.ts + client.ts (Web Workers)
src/components/ GameBoard and the Assist / Solver lab / Settings / History panels
src/composables/useGame.ts   session: stats, history, share links, hint/odds/autoplay
scripts/gen_fixtures.py      drives the original Python code to record parity fixtures
scripts/sweep.ts             headless density sweeps on worker threads (npm run sweep)
test/           parity, solver and benchmark suites
```
