<script setup lang="ts">
/**
 * The minefield. Input mapping follows game.py:
 *  - click_to_flag (classic): primary flags, secondary opens; otherwise the reverse;
 *  - a second primary click on the same cell within double_click_time chords;
 *  - superchord 'keyup': any key release superchords; 'q' surrenders.
 * Additions: clicking an open number chords (modern mode), middle click / both buttons chord,
 * long-press flags on touch, a flag-mode toggle, and full keyboard play.
 */
import {computed, ref, watch} from 'vue'
import {type GameSession} from '../composables/useGame'
import {cellName} from '../engine/presets'

const props = defineProps<{
    session: GameSession
    cellSize: number
    flagMode: boolean
}>()

/** Cell codes: 0-12 are open numbers (triangles have up to 12 neighbours), then these. */
const CODE_HIDDEN = 20, CODE_FLAG = 21, CODE_BLAST = 22, CODE_MINE = 23, CODE_WRONG = 24

const s = props.session
const board = computed(() => {
    void s.tick.value
    return s.game.value.board
})

const codes = computed<number[]>(() => {
    void s.tick.value
    const g = s.game.value
    const b = g.board
    const out = new Array<number>(b.size)
    const lost = g.phase === 'lost', won = g.phase === 'won'
    for (let i = 0; i < b.size; i++) {
        if (b.open[i]) out[i] = b.mines[i] ? CODE_BLAST : b.proximity[i]
        else if (b.flags[i]) out[i] = lost && !b.mines[i] ? CODE_WRONG : CODE_FLAG
        else if (b.mines[i] && lost) out[i] = CODE_MINE
        else if (b.mines[i] && won) out[i] = CODE_FLAG
        else out[i] = CODE_HIDDEN
    }
    return out
})

// ---------------------------------------------------------------- pointer input

const pressed = ref<number[]>([])
const cursor = ref(-1)
const keyboardMode = ref(false)
let downCell = -1
let downButtons = 0
let longPressTimer: ReturnType<typeof setTimeout> | null = null
let longPressed = false
let lastPrimary = {cell: -1, at: 0}

function cellOf(e: Event): number {
    const el = (e.target as HTMLElement).closest<HTMLElement>('[data-i]')
    return el ? Number(el.dataset.i) : -1
}

function isClassic(): boolean {
    return s.game.value.config.clickToFlag
}

function pressPreview(i: number) {
    const b = board.value
    if (i < 0) {
        pressed.value = []
    } else if (b.open[i]) {
        pressed.value = Array.from(b.topo.neighbors(i)).filter(n => !b.open[n] && !b.flags[n])
    } else if (!b.flags[i]) {
        pressed.value = [i]
    } else pressed.value = []
}

function onPointerDown(e: PointerEvent) {
    keyboardMode.value = false
    if (s.game.value.over) return
    const i = cellOf(e)
    if (i < 0) return
    downCell = i
    downButtons = e.buttons
    longPressed = false
    if (e.button === 0 || e.pointerType === 'touch') pressPreview(i)
    if (e.pointerType === 'touch') {
        longPressTimer = setTimeout(() => {
            longPressed = true
            pressed.value = []
            secondary(i)
            navigator.vibrate?.(15)
        }, 380)
    }
}

function clearLongPress() {
    if (longPressTimer) clearTimeout(longPressTimer)
    longPressTimer = null
}

function onPointerMove(e: PointerEvent) {
    if (downCell < 0) return
    const i = cellOf(e)
    if (i !== downCell) {
        clearLongPress()
        if (e.pointerType !== 'touch' && (downButtons & 1)) {
            downCell = i
            pressPreview(i)
        }
    }
}

function onPointerUp(e: PointerEvent) {
    clearLongPress()
    const i = cellOf(e)
    const started = downCell
    const buttons = downButtons
    downCell = -1
    pressed.value = []
    if (s.game.value.over) {
        // game.py: any click after the game ends starts a new one (classic only; the modern
        // layout keeps the finished board on screen until New game).
        if (isClassic()) s.newGame()
        return
    }
    if (i < 0 || i !== started || longPressed) return

    if (e.button === 1 || ((buttons & 1) && (buttons & 2))) return s.chord(i)
    if (e.button === 2) return secondary(i)
    if (e.button === 0) {
        const t = performance.now()
        const dbl = lastPrimary.cell === i && t - lastPrimary.at <= s.game.value.config.doubleClickTime
        lastPrimary = {cell: i, at: dbl ? 0 : t}
        if (dbl) return s.chord(i)
        if (props.flagMode && e.pointerType === 'touch') return secondary(i)
        return primary(i)
    }
}

/** Primary button: flag in classic mode; otherwise open (or chord an open number). */
function primary(i: number) {
    if (isClassic()) return s.flag(i)
    if (board.value.open[i]) return s.chord(i)
    s.reveal(i)
}

/** Secondary button: open in classic mode; otherwise flag. */
function secondary(i: number) {
    if (isClassic()) return s.reveal(i)
    s.flag(i)
}

// ---------------------------------------------------------------- keyboard

const root = ref<HTMLElement | null>(null)

/** Column (half-cell units) the cursor tries to keep while moving up and down. */
let cursorCol2 = -1

function onKeyDown(e: KeyboardEvent) {
    const g = s.game.value
    const topo = g.board.topo
    const move = (dx: number, dy: number) => {
        keyboardMode.value = true
        e.preventDefault()
        if (cursor.value < 0) {
            // start in the middle of the board
            const mid = topo.cellAt(topo.cols2 / 2 - 1, Math.floor(topo.rows / 2))
            cursor.value = mid >= 0 ? mid : Math.floor(topo.size / 2)
            cursorCol2 = topo.col2[cursor.value]
            return
        }
        const i = cursor.value
        const row = topo.row[i]
        if (dx) {
            // stay within the row
            const next = i + dx
            if (next >= 0 && next < topo.size && topo.row[next] === row) cursor.value = next
            cursorCol2 = topo.col2[cursor.value]
            return
        }
        // nearest cell in the next row to the remembered column (hex rows are offset)
        const r = row + dy
        if (r < 0 || r >= topo.rows) return
        if (cursorCol2 < 0) cursorCol2 = topo.col2[i]
        for (let d = 0; d < topo.cols2; d++) {
            for (const c of d ? [cursorCol2 - d, cursorCol2 + d] : [cursorCol2]) {
                const n = topo.cellAt(c, r)
                if (n >= 0) {
                    cursor.value = n
                    return
                }
            }
        }
    }
    const at = cursor.value
    switch (e.key) {
        case 'ArrowLeft': case 'h': return move(-1, 0)
        case 'ArrowRight': case 'l': return move(1, 0)
        case 'ArrowUp': case 'k': return move(0, -1)
        case 'ArrowDown': case 'j': return move(0, 1)
        case 'Enter': case ' ':
            e.preventDefault()
            if (g.over) return s.newGame()
            if (at >= 0) {
                if (board.value.open[at]) s.chord(at)
                else s.reveal(at)
            }
            return
        case 'f': if (at >= 0) s.flag(at); return
        case 'c': if (at >= 0) s.chord(at); return
    }
}

function onKeyUp(e: KeyboardEvent) {
    const g = s.game.value
    if (g.phase !== 'playing') return
    if (e.key === 'q') return s.surrender()
    if (g.config.superchord === 'keyup') s.superchord()
}

watch(() => s.game.value, () => {
    cursor.value = -1
    cursorCol2 = -1
    lastPrimary = {cell: -1, at: 0}
})

const cursorLabel = computed(() => {
    void s.tick.value
    const i = cursor.value
    if (i < 0 || !keyboardMode.value) return ''
    const code = codes.value[i]
    const what = code <= 12 ? (code === 0 ? 'open, empty' : `open, ${code}`)
        : code === CODE_FLAG ? 'flagged' : code === CODE_HIDDEN ? 'hidden' : 'mine'
    return `${cellName(board.value.topo, i)}: ${what}`
})

// ---------------------------------------------------------------- overlay

function probabilityOf(i: number): number {
    const p = s.probability.value
    if (!p || codes.value[i] !== CODE_HIDDEN) return -1
    const v = p[i]
    return Number.isNaN(v) ? -1 : v
}

function heat(p: number): string {
    // 0 → teal (safe), ~10% → yellow-green, ~25% → amber, ≥50% → red: risk shows early
    const hue = 160 * (1 - p) ** 4
    return `hsl(${hue.toFixed(0)} 70% 52% / 0.78)`
}

function pctLabel(p: number): string {
    if (p <= 0) return '0'
    if (p >= 1) return '100'
    const v = p * 100
    return v < 1 ? '<1' : v > 99 ? '>99' : v.toFixed(0)
}

// ---------------------------------------------------------------- layout

const isHex = computed(() => s.game.value.config.shape === 'hex')
const isTri = computed(() => s.game.value.config.shape === 'tri')

/** Pointy-top hexagon in a cellSize-wide box, scaled by k about its centre (k = 1 tiles exactly). */
function hexPoints(k: number): string {
    const p = (x: number, y: number) => `${(50 + x * k).toFixed(2)}% ${(50 + y * k).toFixed(2)}%`
    return [p(0, -50), p(50, -25), p(50, 25), p(0, 50), p(-50, 25), p(-50, -25)].join(', ')
}
const HEX_TILE = `polygon(${hexPoints(0.92)})`
const HEX_GROUND = `polygon(${hexPoints(1)})`
const HEX_RING = `polygon(evenodd, ${hexPoints(0.9)}, ${hexPoints(0.66)})`

/**
 * Equilateral triangle in a cellSize x (cellSize * √3/2) box, scaled by k about its centre, which
 * is also its incentre, so scaling insets every edge by the same amount.
 */
function triPoints(up: boolean, k: number): string {
    const cy = up ? 200 / 3 : 100 / 3
    const p = (x: number, y: number) => `${(50 + (x - 50) * k).toFixed(2)}% ${(cy + (y - cy) * k).toFixed(2)}%`
    return (up ? [p(50, 0), p(100, 100), p(0, 100)] : [p(0, 0), p(100, 0), p(50, 100)]).join(', ')
}

function triVars(w: number): Record<string, string> {
    const edge = 1 - 0.6 / (w / (2 * Math.sqrt(3))) // 0.6 px in from each edge
    const out: Record<string, string> = {}
    for (const [name, up] of [['up', true], ['down', false]] as const) {
        out[`--tri-tile-${name}`] = `polygon(${triPoints(up, 0.86)})`
        out[`--tri-ground-${name}`] = `polygon(${triPoints(up, 1)})`
        out[`--tri-ring-${name}`] = `polygon(evenodd, ${triPoints(up, 0.84)}, ${triPoints(up, 0.5)})`
        out[`--tri-edge-${name}`] = `polygon(evenodd, ${triPoints(up, 1)}, ${triPoints(up, edge)})`
    }
    return out
}

/**
 * Board grid: squares are a plain grid; hexes and triangles use half-cell columns so hex rows can
 * be indented and neighbouring triangles can overlap by half.
 */
const boardStyle = computed(() => {
    const topo = board.value.topo
    const w = props.cellSize
    if (isTri.value) {
        const h = (w * Math.sqrt(3)) / 2
        return {
            '--cell': `${w}px`,
            '--cell-h': `${h}px`,
            ...triVars(w),
            gridTemplateColumns: `repeat(${topo.cols2}, ${w / 2}px)`,
            gridTemplateRows: `repeat(${topo.rows}, ${h}px)`,
        }
    }
    if (!isHex.value) return {'--cell': `${w}px`, gridTemplateColumns: `repeat(${topo.cols2 / 2}, var(--cell))`}
    const h = (w * 2) / Math.sqrt(3)
    return {
        '--cell': `${w}px`,
        '--cell-h': `${h}px`,
        '--poly-tile': HEX_TILE,
        '--poly-ground': HEX_GROUND,
        '--poly-ring': HEX_RING,
        // a 0.6 px outline inside each opened hex; neighbours together draw a ~1 px grid line
        '--poly-edge': `polygon(evenodd, ${hexPoints(1)}, ${hexPoints(1 - (2 * 0.6) / w)})`,
        gridTemplateColumns: `repeat(${topo.cols2}, ${w / 2}px)`,
        gridTemplateRows: `repeat(${topo.rows}, ${h * 0.75}px)`,
        paddingBottom: `${6 + h * 0.25}px`,
    }
})

/** Grid placement of each cell (hex and triangle). */
const placement = computed(() => {
    if (!isHex.value && !isTri.value) return null
    const topo = board.value.topo
    return Array.from({length: topo.size}, (_, i) => ({gridColumn: `${1 + topo.col2[i]} / span 2`, gridRow: `${1 + topo.row[i]}`}))
})

/** Re-key cells when the layout changes so v-memo never keeps a stale position. */
const layoutKey = computed(() => {
    const {width, height, shape} = s.game.value.config
    return `${shape ?? 'square'}${width}x${height}`
})

function cellStyle(i: number) {
    const p = probabilityOf(i)
    const pos = placement.value?.[i]
    if (p < 0) return pos
    return {...pos, '--heat': heat(p)}
}

const pressedSet = computed(() => new Set(pressed.value))
const hintCell = computed(() => s.hint.value?.cell ?? -1)
const hintKind = computed(() => s.hint.value?.kind ?? '')
const showPct = computed(() => props.cellSize >= (isTri.value ? 44 : 26))
/** Triangles: which way each cell points (null on other shapes). */
const upward = computed(() => {
    if (!isTri.value) return null
    const topo = board.value.topo
    return Array.from({length: topo.size}, (_, i) => topo.up(i))
})

defineExpose({focus: () => root.value?.focus()})
</script>

<template>
  <div
    ref="root"
    class="board"
    :class="{over: session.game.value.over, classic: session.game.value.config.clickToFlag, 'kbd': keyboardMode, hex: isHex, tri: isTri, poly: isHex || isTri}"
    :style="boardStyle"
    tabindex="0"
    role="application"
    aria-roledescription="minefield"
    :aria-label="`${isHex ? `Hexagonal minefield, radius ${session.game.value.config.radius}` : `${isTri ? 'Triangular minefield' : 'Minefield'}, ${session.game.value.config.width} by ${session.game.value.config.height}`}. Arrow keys move, Enter opens, F flags, C chords.`"
    @pointerdown="onPointerDown"
    @pointermove="onPointerMove"
    @pointerup="onPointerUp"
    @pointercancel="pressed = []; downCell = -1"
    @contextmenu.prevent
    @keydown="onKeyDown"
    @keyup="onKeyUp"
  >
    <div
      v-for="(code, i) in codes"
      :key="`${layoutKey}-${i}`"
      v-memo="[code, pressedSet.has(i), cursor === i && keyboardMode, hintCell === i && hintKind, probabilityOf(i), showPct]"
      :data-i="i"
      class="cell"
      :class="[
        code <= 12 ? `open n${code}` : '',
        upward ? (upward[i] ? 'up' : 'down') : '',
        {
          wide: code >= 10 && code <= 12,
          hidden: code === CODE_HIDDEN,
          flag: code === CODE_FLAG,
          blast: code === CODE_BLAST,
          mine: code === CODE_MINE,
          wrong: code === CODE_WRONG,
          pressed: pressedSet.has(i),
          cursor: cursor === i && keyboardMode,
          hint: hintCell === i,
          [`hint-${hintKind}`]: hintCell === i,
          heat: probabilityOf(i) >= 0,
        },
      ]"
      :style="cellStyle(i)"
    >
      <template v-if="code >= 1 && code <= 12">
        {{ code }}
      </template>
      <svg
        v-else-if="code === CODE_FLAG || code === CODE_WRONG"
        class="glyph"
        viewBox="0 0 24 24"
        aria-hidden="true"
      >
        <path
          d="M7 3v18"
          stroke="currentColor"
          stroke-width="2.2"
          stroke-linecap="round"
        />
        <path
          d="M8 4h10l-3 4 3 4H8z"
          fill="var(--marker)"
          stroke="var(--marker-edge)"
          stroke-width="1.2"
          stroke-linejoin="round"
        />
        <path
          v-if="code === CODE_WRONG"
          d="M4 4l16 16M20 4L4 20"
          stroke="var(--blast)"
          stroke-width="2.4"
          stroke-linecap="round"
        />
      </svg>
      <svg
        v-else-if="code === CODE_BLAST || code === CODE_MINE"
        class="glyph"
        viewBox="0 0 24 24"
        aria-hidden="true"
      >
        <circle
          cx="12"
          cy="12"
          r="5.5"
          fill="currentColor"
        />
        <path
          d="M12 3v4M12 17v4M3 12h4M17 12h4M5.6 5.6l2.8 2.8M15.6 15.6l2.8 2.8M5.6 18.4l2.8-2.8M15.6 8.4l2.8-2.8"
          stroke="currentColor"
          stroke-width="2"
          stroke-linecap="round"
        />
        <circle
          cx="10"
          cy="10"
          r="1.6"
          fill="var(--paper)"
        />
      </svg>
      <span
        v-else-if="code === CODE_HIDDEN && showPct && probabilityOf(i) >= 0"
        class="pct"
      >{{ pctLabel(probabilityOf(i)) }}</span>
    </div>
    <div
      class="sr-only"
      aria-live="polite"
    >
      {{ cursorLabel }}
    </div>
  </div>
</template>

<style scoped>
.board {
  display: grid;
  gap: 0;
  width: max-content;
  padding: 6px;
  background: var(--slate-deep);
  border-radius: 10px;
  box-shadow: 0 1px 0 rgb(255 255 255 / 0.08) inset, 0 18px 40px -24px rgb(10 25 35 / 0.6);
  touch-action: manipulation;
  user-select: none;
  -webkit-user-select: none;
  -webkit-touch-callout: none;
  outline: none;
}

.board:focus-visible {
  box-shadow: 0 0 0 3px var(--focus), 0 18px 40px -24px rgb(10 25 35 / 0.6);
}

.cell {
  position: relative;
  width: var(--cell);
  height: var(--cell);
  display: grid;
  place-items: center;
  font-weight: 800;
  font-size: calc(var(--cell) * 0.56);
  line-height: 1;
  font-variant-numeric: tabular-nums;
  cursor: default;
}

/* Raised slate tile: light top-left edge, dark bottom-right edge. */
.cell.hidden,
.cell.flag {
  background: var(--tile);
  box-shadow:
    inset calc(var(--cell) * 0.07) calc(var(--cell) * 0.07) 0 var(--tile-hi),
    inset calc(var(--cell) * -0.07) calc(var(--cell) * -0.07) 0 var(--tile-lo);
  cursor: pointer;
}

.cell.hidden:hover {
  background: var(--tile-hover);
}

.over .cell.hidden,
.over .cell.flag {
  cursor: default;
}

.cell.pressed {
  background: var(--paper-dim);
  box-shadow: inset 0 0 0 0.5px var(--grid);
}

/* Opened ground: chart paper with a faint survey grid. */
.cell.open,
.cell.blast,
.cell.mine,
.cell.wrong {
  background: var(--paper);
  box-shadow: inset 0 0 0 0.5px var(--grid);
}

.cell.mine {
  color: var(--ink);
  background: var(--paper-dim);
}

.cell.blast {
  color: var(--ink);
  background: var(--blast);
}

.cell.wrong {
  background: var(--paper-dim);
}

.glyph {
  width: 66%;
  height: 66%;
  color: var(--ink);
}

.flag .glyph {
  color: var(--tile-ink);
}

.n1 { color: var(--n1); }
.n2 { color: var(--n2); }
.n3 { color: var(--n3); }
.n4 { color: var(--n4); }
.n5 { color: var(--n5); }
.n6 { color: var(--n6); }
.n7 { color: var(--n7); }
.n8 { color: var(--n8); }
.n9 { color: var(--n9); }
.n10 { color: var(--n10); }
.n11 { color: var(--n11); }
.n12 { color: var(--n12); }

/* Odds overlay: tint the tile, keep its bevel. */
.cell.hidden.heat {
  background: linear-gradient(var(--heat), var(--heat)), var(--tile);
}

.pct {
  font-size: calc(var(--cell) * 0.34);
  font-weight: 700;
  color: rgb(10 20 26 / 0.85);
  letter-spacing: -0.02em;
}

.cell.cursor {
  outline: 2px solid var(--focus);
  outline-offset: -2px;
  z-index: 1;
}

.cell.hint::after {
  content: "";
  position: absolute;
  inset: 1px;
  border-radius: 3px;
  border: 3px solid var(--hint-ring);
  animation: ping 1.1s ease-out 3;
  pointer-events: none;
}

.cell.hint-safe { --hint-ring: var(--safe); }
.cell.hint-mine { --hint-ring: var(--blast); }
.cell.hint-guess { --hint-ring: var(--marker); }

@keyframes ping {
  0% { transform: scale(1.5); opacity: 0; }
  60% { transform: scale(1); opacity: 1; }
  100% { transform: scale(1); opacity: 1; }
}

@media (prefers-reduced-motion: reduce) {
  .cell.hint::after { animation: none; }
}

/*
 * Hexagons and triangles: cells are clipped to their polygon, so bevels, the cursor and the hint ring are drawn
 * inside the shape rather than with box shadows and outlines (which the clip would cut off).
 * Hidden tiles are inset to leave a slate seam; opened ground tiles exactly.
 */
.poly .cell {
  height: var(--cell-h);
  font-size: calc(var(--cell) * 0.52);
  clip-path: var(--poly-ground);
}

.poly .cell.hidden,
.poly .cell.flag {
  --face: linear-gradient(160deg, var(--tile-hi), var(--tile) 30%, var(--tile) 70%, var(--tile-lo));
  background: var(--face);
  box-shadow: none;
  clip-path: var(--poly-tile);
}

.poly .cell.hidden:hover {
  background: linear-gradient(var(--tile-hover), var(--tile-hover));
}

.poly .cell.hidden.heat {
  background: linear-gradient(var(--heat), var(--heat)), var(--face);
}

.poly .cell.pressed {
  background: var(--paper-dim);
  clip-path: var(--poly-tile);
}

.poly .cell.open,
.poly .cell.blast,
.poly .cell.mine,
.poly .cell.wrong {
  box-shadow: none;
}

.poly .cell.cursor {
  outline: none;
}

/* Opened ground draws its own grid line (the square grid uses an inset shadow, which a clip-path
   would cut off). The cursor ring replaces it on the cursor cell. */
.poly .cell.open:not(.cursor)::before,
.poly .cell.blast:not(.cursor)::before,
.poly .cell.mine:not(.cursor)::before,
.poly .cell.wrong:not(.cursor)::before {
  content: "";
  position: absolute;
  inset: 0;
  background: var(--grid);
  clip-path: var(--poly-edge);
  pointer-events: none;
}

.poly .cell.cursor::before,
.poly .cell.hint::after {
  content: "";
  position: absolute;
  inset: 0;
  border: 0;
  border-radius: 0;
  clip-path: var(--poly-ring);
  pointer-events: none;
}

.poly .cell.cursor::before {
  background: var(--focus);
}

.poly .cell.hint::after {
  background: var(--hint-ring);
}

/*
 * Triangles point up or down and overlap their neighbours by half a cell. Content sits at the
 * triangle's centre, a third of the way in from its base, and is sized to the inscribed circle.
 */
.tri .cell.up {
  --poly-tile: var(--tri-tile-up);
  --poly-ground: var(--tri-ground-up);
  --poly-ring: var(--tri-ring-up);
  --poly-edge: var(--tri-edge-up);
  padding-top: calc(var(--cell-h) / 3);
}

.tri .cell.down {
  --poly-tile: var(--tri-tile-down);
  --poly-ground: var(--tri-ground-down);
  --poly-ring: var(--tri-ring-down);
  --poly-edge: var(--tri-edge-down);
  padding-bottom: calc(var(--cell-h) / 3);
}

.tri .cell {
  font-size: calc(var(--cell) * 0.38);
}

.tri .cell.wide {
  font-size: calc(var(--cell) * 0.31);
  letter-spacing: -0.04em;
}

.tri .glyph {
  width: calc(var(--cell) * 0.34);
  height: calc(var(--cell) * 0.34);
}

.tri .pct {
  font-size: calc(var(--cell) * 0.19);
}

.sr-only {
  position: absolute;
  width: 1px;
  height: 1px;
  overflow: hidden;
  clip-path: inset(50%);
  white-space: nowrap;
}
</style>
