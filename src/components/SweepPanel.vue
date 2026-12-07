<script setup lang="ts">
import {computed, ref} from 'vue'
import {type GameSession} from '../composables/useGame'
import {useSweep} from '../composables/useSweep'
import {describeConfig} from '../engine/presets'
import {SWEEP_AGENTS, type SweepAxis, sweepCsv, sweepJson, sweepPoints, wilson} from '../solver/sweep'

const props = defineProps<{session: GameSession}>()
const {config} = props.session
const {run, tick, running, error, start, stop} = useSweep()

// ---- inputs -------------------------------------------------------------------------------

const axisKind = ref<'density' | 'mines'>('density')
const fromPct = ref(5)
const toPct = ref(30)
const stepPct = ref(2.5)
const minesText = ref('')
const picked = ref<string[]>(['strategic', 'trivial', 'pair', 'exact'])
const games = ref(100)

const axis = computed<SweepAxis>(() => axisKind.value === 'density'
    ? {kind: 'density', from: fromPct.value / 100, to: toPct.value / 100, step: stepPct.value / 100}
    : {kind: 'mines', counts: minesText.value.split(/[\s,;]+/).map(Number).filter(n => Number.isFinite(n) && n > 0)})
const preview = computed(() => sweepPoints(config.value, axis.value))
const agents = computed(() => SWEEP_AGENTS.filter(a => picked.value.includes(a.id)))
const totalGames = computed(() => preview.value.length * agents.value.length * games.value)
const countBoard = computed(() => config.value.mineModel.kind === 'count')

const previewText = computed(() => {
    const ps = preview.value
    if (!ps.length) return 'No boards to play.'
    const first = ps[0], last = ps[ps.length - 1]
    const span = first.mines !== null && last.mines !== null
        ? `${first.mines}–${last.mines} mines (${pct0(first.density)}–${pct0(last.density)})`
        : `${pct0(first.density)}–${pct0(last.density)} density`
    return `${ps.length} board${ps.length === 1 ? '' : 's'}, ${span}`
})

function begin() {
    if (!preview.value.length || !agents.value.length) return
    start({
        config: {...config.value},
        axis: axis.value,
        agents: agents.value,
        games: games.value,
        startSeed: Math.floor(Math.random() * 1e9),
    })
}

// ---- results ------------------------------------------------------------------------------

type Metric = 'win' | 'cleared' | 'guesses'
const metric = ref<Metric>('win')
const METRICS: {id: Metric, label: string}[] = [
    {id: 'win', label: 'Win rate'},
    {id: 'cleared', label: 'Board cleared'},
    {id: 'guesses', label: 'Guesses / game'},
]

interface Mark {
    x: number
    y: number
    lo: number | null
    hi: number | null
    games: number
}

interface Series {
    id: string
    name: string
    marks: (Mark | null)[]
}

const progress = computed(() => {
    void tick.value
    const r = run.value
    if (!r) return {done: 0, total: 0}
    let done = 0
    for (const row of r.cells) for (const c of row) done += c.done
    return {done, total: r.points.length * r.spec.agents.length * r.spec.games}
})

const series = computed<Series[]>(() => {
    void tick.value
    const r = run.value
    if (!r) return []
    return r.spec.agents.map((a, ai) => ({
        id: a.id,
        name: a.short,
        marks: r.points.map((p, pi) => {
            const s = r.cells[ai][pi].summary
            if (!s || !s.games) return null
            if (metric.value === 'win') {
                const [lo, hi] = wilson(s.won, s.games)
                return {x: p.density, y: s.winRate, lo, hi, games: s.games}
            }
            const y = metric.value === 'cleared' ? s.meanProgress : s.meanGuesses
            return {x: p.density, y, lo: null, hi: null, games: s.games}
        }),
    }))
})

// ---- chart geometry -------------------------------------------------------------------------

const W = 320, H = 210
const M = {left: 36, right: 10, top: 10, bottom: 30}
const plotW = W - M.left - M.right, plotH = H - M.top - M.bottom

const xDomain = computed<[number, number]>(() => {
    const ps = run.value?.points ?? []
    if (!ps.length) return [0, 1]
    const lo = ps[0].density, hi = ps[ps.length - 1].density
    return lo === hi ? [lo - 0.01, hi + 0.01] : [lo, hi]
})

const yMax = computed(() => {
    if (metric.value !== 'guesses') return 1
    let m = 0
    for (const s of series.value) for (const k of s.marks) if (k) m = Math.max(m, k.y)
    return niceCeil(m || 1)
})

const sx = (x: number) => M.left + ((x - xDomain.value[0]) / (xDomain.value[1] - xDomain.value[0])) * plotW
const sy = (y: number) => M.top + plotH - (y / yMax.value) * plotH

const xTicks = computed(() => ticks(xDomain.value[0], xDomain.value[1], 5))
const yTicks = computed(() => ticks(0, yMax.value, 4))

function ticks(lo: number, hi: number, n: number): number[] {
    const raw = (hi - lo) / n
    const mag = 10 ** Math.floor(Math.log10(raw))
    const step = [1, 2, 2.5, 5, 10].map(f => f * mag).find(s => s >= raw) ?? raw
    const out: number[] = []
    for (let v = Math.ceil(lo / step - 1e-9) * step; v <= hi + 1e-9; v += step) out.push(+v.toFixed(10))
    return out
}

function niceCeil(v: number): number {
    const mag = 10 ** Math.floor(Math.log10(v))
    return ([1, 2, 2.5, 5, 10].map(f => f * mag).find(s => s >= v) ?? v)
}

/** Polyline segments, broken where a point has no results yet. */
function paths(s: Series): string[] {
    const out: string[] = []
    let cur: string[] = []
    for (const m of s.marks) {
        if (m) cur.push(`${sx(m.x).toFixed(1)},${sy(m.y).toFixed(1)}`)
        else if (cur.length) {
            out.push(cur.join(' '))
            cur = []
        }
    }
    if (cur.length) out.push(cur.join(' '))
    return out
}

/** Confidence band as one polygon per unbroken run of points. */
function bands(s: Series): string[] {
    const out: string[] = []
    let run: Mark[] = []
    const flush = () => {
        if (run.length > 1) {
            const top = run.map(m => `${sx(m.x).toFixed(1)},${sy(m.hi ?? m.y).toFixed(1)}`)
            const bottom = run.slice().reverse().map(m => `${sx(m.x).toFixed(1)},${sy(m.lo ?? m.y).toFixed(1)}`)
            out.push([...top, ...bottom].join(' '))
        }
        run = []
    }
    for (const m of s.marks) {
        if (m && m.lo !== null) run.push(m)
        else flush()
    }
    flush()
    return out
}

// ---- hover --------------------------------------------------------------------------------

const hover = ref<number | null>(null)
const svgEl = ref<SVGSVGElement | null>(null)

function onMove(e: PointerEvent) {
    const r = run.value
    const el = svgEl.value
    if (!r || !el || !r.points.length) return
    const box = el.getBoundingClientRect()
    const x = ((e.clientX - box.left) / box.width) * W
    let best = 0
    for (let i = 1; i < r.points.length; i++) {
        if (Math.abs(sx(r.points[i].density) - x) < Math.abs(sx(r.points[best].density) - x)) best = i
    }
    hover.value = best
}

const tip = computed(() => {
    const i = hover.value
    const r = run.value
    if (i === null || !r || i >= r.points.length) return null
    const p = r.points[i]
    const left = (sx(p.density) / W) * 100
    return {
        left: Math.min(66, Math.max(34, left)),
        x: sx(p.density),
        title: p.mines !== null ? `${p.mines} mines · ${pct1(p.density)}` : `${pct1(p.density)} density`,
        rows: series.value.map(s => ({id: s.id, name: s.name, m: s.marks[i]})),
    }
})

// ---- formatting / export ------------------------------------------------------------------

function pct0(v: number) {
    return `${Math.round(v * 100)}%`
}

function pct1(v: number) {
    return `${(v * 100).toFixed(1).replace(/\.0$/, '')}%`
}

function fmt(m: Mark | null): string {
    if (!m) return '–'
    if (metric.value === 'guesses') return m.y.toFixed(1)
    return pct1(m.y)
}

function interval(m: Mark | null): string {
    if (!m || m.lo === null || m.hi === null) return ''
    return `${pct0(m.lo)}–${pct0(m.hi)}`
}

function download(kind: 'csv' | 'json') {
    const r = run.value
    if (!r) return
    const body = kind === 'csv' ? sweepCsv(r) : sweepJson(r)
    const blob = new Blob([body], {type: kind === 'csv' ? 'text/csv' : 'application/json'})
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = `sweep-${new Date(r.startedAt).toISOString().slice(0, 19).replace(/[:T]/g, '-')}.${kind}`
    a.click()
    setTimeout(() => URL.revokeObjectURL(url), 1000)
}
</script>

<template>
  <section>
    <h2>Density sweep</h2>
    <p class="fine">
      Plays every chosen agent at a range of mine densities on this board
      ({{ describeConfig(config) }}). All agents play the same boards at each density.
    </p>

    <div class="grid">
      <label class="field">
        <span>Sweep over</span>
        <select v-model="axisKind">
          <option value="density">Mine density</option>
          <option value="mines">Mine counts</option>
        </select>
      </label>
      <label class="field">
        <span>Games per point</span>
        <select v-model.number="games">
          <option :value="50">50</option>
          <option :value="100">100</option>
          <option :value="200">200</option>
          <option :value="500">500</option>
          <option :value="1000">1,000</option>
        </select>
      </label>
    </div>

    <div
      v-if="axisKind === 'density'"
      class="grid three"
    >
      <label class="field">
        <span>From %</span>
        <input
          v-model.number="fromPct"
          type="number"
          min="1"
          max="90"
          step="0.5"
        >
      </label>
      <label class="field">
        <span>To %</span>
        <input
          v-model.number="toPct"
          type="number"
          min="1"
          max="90"
          step="0.5"
        >
      </label>
      <label class="field">
        <span>Step %</span>
        <input
          v-model.number="stepPct"
          type="number"
          min="0.5"
          max="50"
          step="0.5"
        >
      </label>
    </div>
    <label
      v-else
      class="field"
    >
      <span>Mine counts</span>
      <input
        v-model="minesText"
        type="text"
        inputmode="numeric"
        placeholder="10, 15, 20, 25"
      >
    </label>
    <p class="fine">
      {{ previewText }}.<template v-if="axisKind === 'density' && countBoard">
        Mine counts are rounded from the density.
      </template>
    </p>

    <fieldset class="agents">
      <legend>Agents</legend>
      <label
        v-for="a in SWEEP_AGENTS"
        :key="a.id"
        class="agent"
      >
        <input
          v-model="picked"
          type="checkbox"
          :value="a.id"
        >
        <span
          class="swatch"
          :class="`s-${a.id}`"
        />
        {{ a.name }}
      </label>
    </fieldset>

    <div class="row">
      <button
        v-if="!running"
        type="button"
        class="btn primary"
        :disabled="!preview.length || !agents.length"
        @click="begin"
      >
        Run sweep ({{ totalGames.toLocaleString() }} games)
      </button>
      <button
        v-else
        type="button"
        class="btn"
        @click="stop"
      >
        Stop sweep
      </button>
    </div>

    <template v-if="run">
      <div class="run-head">
        <div class="fine">
          {{ describeConfig(run.spec.config) }} · {{ run.spec.games }} games per point
        </div>
        <progress
          v-if="running"
          :value="progress.done"
          :max="progress.total"
        />
        <p
          v-if="running || error"
          class="fine"
        >
          <template v-if="error">
            {{ error }}:
          </template>
          {{ progress.done.toLocaleString() }} of {{ progress.total.toLocaleString() }} games played
        </p>
      </div>

      <div
        class="seg"
        role="radiogroup"
        aria-label="Chart metric"
      >
        <button
          v-for="m in METRICS"
          :key="m.id"
          type="button"
          role="radio"
          :aria-checked="metric === m.id"
          :class="{on: metric === m.id}"
          @click="metric = m.id"
        >
          {{ m.label }}
        </button>
      </div>

      <ul class="legend">
        <li
          v-for="s in series"
          :key="s.id"
        >
          <span
            class="swatch"
            :class="`s-${s.id}`"
          />{{ s.name }}
        </li>
      </ul>

      <div class="chart">
        <svg
          ref="svgEl"
          :viewBox="`0 0 ${W} ${H}`"
          role="img"
          :aria-label="`${METRICS.find(m => m.id === metric)?.label} against mine density, one line per agent. The table below lists the values.`"
          @pointermove="onMove"
          @pointerleave="hover = null"
        >
          <g class="grid-lines">
            <line
              v-for="t in yTicks"
              :key="`y${t}`"
              :x1="M.left"
              :x2="W - M.right"
              :y1="sy(t)"
              :y2="sy(t)"
            />
          </g>
          <g class="axis">
            <text
              v-for="t in yTicks"
              :key="`yl${t}`"
              :x="M.left - 6"
              :y="sy(t) + 3.5"
              text-anchor="end"
            >{{ metric === 'guesses' ? t : pct0(t) }}</text>
            <text
              v-for="t in xTicks"
              :key="`xl${t}`"
              :x="sx(t)"
              :y="H - M.bottom + 14"
              text-anchor="middle"
            >{{ pct1(t) }}</text>
            <text
              :x="M.left + plotW / 2"
              :y="H - 3"
              text-anchor="middle"
              class="axis-title"
            >Mine density</text>
          </g>
          <g
            v-for="s in series"
            :key="s.id"
            :class="`s-${s.id}`"
          >
            <polygon
              v-for="(b, k) in bands(s)"
              :key="`b${k}`"
              class="band"
              :points="b"
            />
          </g>
          <line
            v-if="tip"
            class="crosshair"
            :x1="tip.x"
            :x2="tip.x"
            :y1="M.top"
            :y2="M.top + plotH"
          />
          <g
            v-for="s in series"
            :key="`l${s.id}`"
            :class="`s-${s.id}`"
          >
            <polyline
              v-for="(p, k) in paths(s)"
              :key="k"
              class="line"
              :points="p"
            />
            <template
              v-for="(m, k) in s.marks"
              :key="`d${k}`"
            >
              <circle
                v-if="m"
                class="dot"
                :class="{hot: hover === k}"
                :cx="sx(m.x)"
                :cy="sy(m.y)"
                :r="hover === k ? 4.5 : 3"
              />
            </template>
          </g>
        </svg>
        <div
          v-if="tip"
          class="tip"
          :style="{left: `${tip.left}%`}"
        >
          <b>{{ tip.title }}</b>
          <div
            v-for="t in tip.rows"
            :key="t.id"
            class="tip-row"
          >
            <span
              class="swatch"
              :class="`s-${t.id}`"
            />
            <span class="tip-name">{{ t.name }}</span>
            <span class="tip-val">{{ fmt(t.m) }}</span>
            <span
              v-if="metric === 'win'"
              class="tip-ci"
            >{{ interval(t.m) }}</span>
          </div>
          <div
            v-if="metric === 'win'"
            class="tip-note"
          >
            Range: 95% interval, shaded on the chart
          </div>
        </div>
      </div>

      <details class="table-view">
        <summary>Table</summary>
        <div class="table-scroll">
          <table>
            <thead>
              <tr>
                <th scope="col">
                  Density
                </th>
                <th
                  v-for="s in series"
                  :key="s.id"
                  scope="col"
                >
                  {{ s.name }}
                </th>
              </tr>
            </thead>
            <tbody>
              <tr
                v-for="(p, i) in run.points"
                :key="i"
              >
                <th scope="row">
                  {{ pct1(p.density) }}<span
                    v-if="p.mines !== null"
                    class="fine"
                  > ({{ p.mines }})</span>
                </th>
                <td
                  v-for="s in series"
                  :key="s.id"
                >
                  {{ fmt(s.marks[i]) }}
                  <span
                    v-if="metric === 'win' && s.marks[i]"
                    class="fine ci"
                  ><br>{{ interval(s.marks[i]) }}</span>
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      </details>

      <div class="row">
        <button
          type="button"
          class="btn small"
          @click="download('csv')"
        >
          Export CSV
        </button>
        <button
          type="button"
          class="btn small"
          @click="download('json')"
        >
          Export JSON
        </button>
      </div>
      <p class="fine">
        Results stay until the page is reloaded.
      </p>
    </template>
  </section>
</template>

<style scoped>
/* Series colours: fixed per agent, validated for colour-blind separation on both surfaces. */
section {
  --s-exact: #2a78d6;
  --s-pair: #eb6834;
  --s-trivial: #1baf7a;
  --s-strategic: #eda100;
  --s-random: #e87ba4;
}

@media (prefers-color-scheme: dark) {
  section {
    --s-exact: #3987e5;
    --s-pair: #d95926;
    --s-trivial: #199e70;
    --s-strategic: #c98500;
    --s-random: #d55181;
  }
}

.s-exact { --c: var(--s-exact); }
.s-pair { --c: var(--s-pair); }
.s-trivial { --c: var(--s-trivial); }
.s-strategic { --c: var(--s-strategic); }
.s-random { --c: var(--s-random); }

.grid {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 8px;
  margin: 8px 0;
}

.grid.three {
  grid-template-columns: repeat(3, 1fr);
}

.grid .field {
  margin: 0;
}

.field input[type="number"],
.field input[type="text"] {
  width: 100%;
  min-width: 0;
}

.agents {
  border: 0;
  padding: 0;
  margin: 8px 0;
  display: grid;
  gap: 4px;
}

.agents legend {
  font-size: 0.85rem;
  color: var(--ink-soft);
  padding: 0;
  margin-bottom: 4px;
}

.agent {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 0.92rem;
}

.swatch {
  display: inline-block;
  width: 12px;
  height: 3px;
  border-radius: 2px;
  background: var(--c);
  flex: none;
}

.run-head {
  margin-top: 14px;
  border-top: 1px solid var(--line);
  padding-top: 10px;
}

progress {
  width: 100%;
  height: 6px;
  accent-color: var(--tile);
}

.seg {
  display: inline-flex;
  margin: 8px 0 4px;
  border: 1px solid var(--line);
  border-radius: 8px;
  overflow: hidden;
}

.seg button {
  border: 0;
  background: transparent;
  color: var(--ink-soft);
  font: inherit;
  font-size: 0.82rem;
  padding: 4px 9px;
  cursor: pointer;
}

.seg button.on {
  background: var(--well);
  color: var(--ink);
  font-weight: 650;
}

.seg button:focus-visible {
  outline: 2px solid var(--focus);
  outline-offset: -2px;
}

.legend {
  list-style: none;
  margin: 6px 0;
  padding: 0;
  display: flex;
  flex-wrap: wrap;
  gap: 2px 12px;
  font-size: 0.8rem;
  color: var(--ink-soft);
}

.legend li {
  display: flex;
  align-items: center;
  gap: 5px;
}

.chart {
  position: relative;
}

svg {
  display: block;
  width: 100%;
  height: auto;
  touch-action: pan-y;
}

.grid-lines line {
  stroke: var(--line);
  stroke-width: 1;
}

.axis text {
  font-size: 9.5px;
  fill: var(--ink-soft);
  font-variant-numeric: tabular-nums;
}

.axis .axis-title {
  font-size: 10px;
}

.band {
  fill: var(--c);
  opacity: 0.14;
}

.line {
  fill: none;
  stroke: var(--c);
  stroke-width: 2;
  stroke-linejoin: round;
  stroke-linecap: round;
}

.dot {
  fill: var(--c);
  stroke: var(--panel);
  stroke-width: 1.5;
}

.crosshair {
  stroke: var(--ink-soft);
  stroke-width: 1;
  stroke-dasharray: 2 3;
}

.tip {
  position: absolute;
  top: 4px;
  transform: translateX(-50%);
  pointer-events: none;
  background: var(--panel);
  border: 1px solid var(--line);
  border-radius: 8px;
  box-shadow: 0 4px 14px rgb(0 0 0 / 0.12);
  padding: 6px 8px;
  font-size: 0.78rem;
  min-width: 180px;
  white-space: nowrap;
}

.tip-row {
  display: flex;
  align-items: center;
  gap: 6px;
}

.tip-name {
  flex: 1;
  color: var(--ink-soft);
}

.tip-val {
  font-weight: 700;
  font-variant-numeric: tabular-nums;
}

.tip-ci {
  width: 58px;
  text-align: right;
  color: var(--ink-soft);
  font-variant-numeric: tabular-nums;
}

.tip-note {
  margin-top: 2px;
  color: var(--ink-soft);
  font-size: 0.72rem;
}

.table-view {
  margin: 8px 0;
  font-size: 0.85rem;
}

.table-view summary {
  cursor: pointer;
  color: var(--ink-soft);
}

.table-scroll {
  overflow-x: auto;
}

table {
  border-collapse: collapse;
  font-variant-numeric: tabular-nums;
  margin-top: 6px;
}

th, td {
  text-align: right;
  padding: 3px 6px;
  border-bottom: 1px solid var(--line);
  vertical-align: top;
}

.ci {
  white-space: nowrap;
  font-size: 0.72rem;
}

thead th {
  font-size: 0.72rem;
  font-weight: 600;
  color: var(--ink-soft);
  max-width: 80px;
}
</style>
