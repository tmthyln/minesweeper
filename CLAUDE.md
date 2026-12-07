# CLAUDE.md

Web Minesweeper (Vue 3 + Vite + TypeScript), deployed as a static-assets-only Cloudflare Worker
at minesweeper.timothylin.me. Port of `../deepminesweeper` (Python). See README.md for phases.

## Commands

```bash
npm run dev        # vite dev with @cloudflare/vite-plugin (port 5173)
npm test           # vitest; `npx vitest run test/parity.test.ts` for one file
npm run lint       # eslint, type-aware, warnings fail
npm run typecheck  # vue-tsc -b (app, test, node projects)
npm run build
BENCH=1 npx vitest run test/bench.test.ts --silent=false   # solver benchmark tables
npm run fixtures   # regenerate parity fixtures with ../deepminesweeper/venv
npm run sweep -- --preset expert --from 0.1 --to 0.25 --step 0.01 --games 1000 --out runs/x
                   # headless density sweep on worker threads (options: scripts/sweep.ts)
```

## Architecture

- `wrangler.toml`: no `main`; Workers Static Assets serve `dist/` with SPA fallback.
  `public/_headers` sets the CSP (Google Fonts allowed; workers are same-origin).
- Cells are flat row-major indices (`y * width + x`). The Python arrays were `[x, y]`;
  `scripts/gen_fixtures.py` transposes when recording fixtures, and `classicRules.ts` emits
  actions in numpy `argwhere` (x-major) order to match the original exactly.
- `src/engine/board.ts` keeps the Python quirks on purpose (selecting a flag is a no-op,
  flood fill passes through flagged zeros, open mines count as flags for chord/superchord,
  win when flags exactly match mines). Don't "fix" them without updating parity fixtures.
  The one deliberate change: `firstSelect(pos, rng)` relocates cleared mines on fixed-count
  boards (the Classic/density boards still delete them).
- Cell shape (`GameConfig.shape`, `'square' | 'hex' | 'tri'`, absent = square). `topology.ts` owns the
  cell list: square boards are width x height; hex boards are a hexagon of radius R
  (`GameConfig.radius`, width = height = 2R + 1 derived by `clampConfig`, 3R(R+1)+1 cells, axial
  coordinates in reading order); triangle boards are width x height like squares, pointing up
  where x + y is even, 12 neighbours, drawn at col2 = x so neighbours overlap by half a cell. Use `topo.size`, never width * height, for cell counts; seeders
  take a cell count. Engine and solver read neighbours only from the CSR adjacency, and
  `HiddenBoardState.shape` carries the shape into the worker. Drawing uses `topo.row`/`topo.col2`
  (half-cell columns); `GameBoard.vue` draws hex bevels/cursor/hint inside a clip-path.
  Hex and triangle preset sizes and mine counts are in `HEX_SIZES`/`TRI_SIZES` (calibrated to
  square win rates). Board cell codes 0–12 are numbers, so hidden/flag/mine codes start at 20.
- `src/solver/analyze.ts`: trivial rule → pair rule → exact enumeration (groups of cells with
  identical constraint sets, per-component DFS with a node budget, combined via convolution
  for fixed counts or a (p/(1-p))^k prior for density). Flags are untrusted by default.
  Certainty is tracked combinatorially, not from float probabilities.
- The solver runs in `src/solver/worker.ts`; `client.ts` is the main-thread API. Benchmarks
  spawn their own worker so they can be cancelled by terminating it.
- Density sweeps (`src/solver/sweep.ts`): points, task splitting, Wilson intervals, CSV/JSON.
  The browser runs tasks on a worker pool (`runSweep` in `client.ts`, `'sims'` requests);
  `useSweep.ts` keeps the run at module level so it survives tab switches. `npm run sweep` runs
  the TS sources directly in Node (type stripping + `scripts/ts-hooks.mjs`, which adds `.ts` to
  extensionless imports), so `src/` must stay erasable syntax: no enums or parameter properties.
- `src/composables/useGame.ts` owns the session; components get it as a prop.
- `typescript-eslint`'s `no-unnecessary-type-assertion` autofix can strip `as` casts that drive
  `reactive()` inference; prefer explicit generics (`reactive<T>()`).
