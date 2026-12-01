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

const props = defineProps<{
    session: GameSession
    cellSize: number
    flagMode: boolean
}>()

const CODE_HIDDEN = 9, CODE_FLAG = 10, CODE_BLAST = 11, CODE_MINE = 12, CODE_WRONG = 13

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

function onKeyDown(e: KeyboardEvent) {
    const g = s.game.value
    const {width, height} = g.config
    const move = (dx: number, dy: number) => {
        keyboardMode.value = true
        if (cursor.value < 0) cursor.value = Math.floor(height / 2) * width + Math.floor(width / 2)
        else {
            const x = Math.min(width - 1, Math.max(0, (cursor.value % width) + dx))
            const y = Math.min(height - 1, Math.max(0, Math.floor(cursor.value / width) + dy))
            cursor.value = y * width + x
        }
        e.preventDefault()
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
    lastPrimary = {cell: -1, at: 0}
})

const cursorLabel = computed(() => {
    void s.tick.value
    const i = cursor.value
    if (i < 0 || !keyboardMode.value) return ''
    const {width} = s.game.value.config
    const code = codes.value[i]
    const what = code <= 8 ? (code === 0 ? 'open, empty' : `open, ${code}`)
        : code === CODE_FLAG ? 'flagged' : code === CODE_HIDDEN ? 'hidden' : 'mine'
    return `Column ${(i % width) + 1}, row ${Math.floor(i / width) + 1}: ${what}`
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

const pressedSet = computed(() => new Set(pressed.value))
const hintCell = computed(() => s.hint.value?.cell ?? -1)
const hintKind = computed(() => s.hint.value?.kind ?? '')
const showPct = computed(() => props.cellSize >= 26)

defineExpose({focus: () => root.value?.focus()})
</script>

<template>
  <div
    ref="root"
    class="board"
    :class="{over: session.game.value.over, classic: session.game.value.config.clickToFlag, 'kbd': keyboardMode}"
    :style="{
      '--cell': `${cellSize}px`,
      gridTemplateColumns: `repeat(${session.game.value.config.width}, var(--cell))`,
    }"
    tabindex="0"
    role="application"
    aria-roledescription="minefield"
    :aria-label="`Minefield, ${session.game.value.config.width} by ${session.game.value.config.height}. Arrow keys move, Enter opens, F flags, C chords.`"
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
      :key="i"
      v-memo="[code, pressedSet.has(i), cursor === i && keyboardMode, hintCell === i && hintKind, probabilityOf(i), showPct]"
      :data-i="i"
      class="cell"
      :class="[
        code <= 8 ? `open n${code}` : '',
        {
          hidden: code === 9,
          flag: code === 10,
          blast: code === 11,
          mine: code === 12,
          wrong: code === 13,
          pressed: pressedSet.has(i),
          cursor: cursor === i && keyboardMode,
          hint: hintCell === i,
          [`hint-${hintKind}`]: hintCell === i,
        },
      ]"
      :style="probabilityOf(i) >= 0 ? {'--heat': heat(probabilityOf(i))} : undefined"
    >
      <template v-if="code >= 1 && code <= 8">
        {{ code }}
      </template>
      <svg
        v-else-if="code === 10 || code === 13"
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
          v-if="code === 13"
          d="M4 4l16 16M20 4L4 20"
          stroke="var(--blast)"
          stroke-width="2.4"
          stroke-linecap="round"
        />
      </svg>
      <svg
        v-else-if="code === 11 || code === 12"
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
        v-else-if="code === 9 && showPct && probabilityOf(i) >= 0"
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

/* Odds overlay: tint the tile, keep its bevel. */
.cell.hidden[style] {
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

.sr-only {
  position: absolute;
  width: 1px;
  height: 1px;
  overflow: hidden;
  clip-path: inset(50%);
  white-space: nowrap;
}
</style>
