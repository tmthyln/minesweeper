<script setup lang="ts">
import {computed, onBeforeUnmount, onMounted, ref, useTemplateRef} from 'vue'
import GameBoard from './components/GameBoard.vue'
import AssistPanel from './components/AssistPanel.vue'
import LabPanel from './components/LabPanel.vue'
import SettingsPanel from './components/SettingsPanel.vue'
import HistoryPanel from './components/HistoryPanel.vue'
import {useGame} from './composables/useGame'
import {PRESETS, type PresetId} from './engine/presets'

const session = useGame()
const {settings, game, tick, elapsed, stats} = session

const presetIds: PresetId[] = ['beginner', 'intermediate', 'expert', 'classic', 'custom']
const presetName = (id: PresetId) => (id === 'custom' ? 'Custom' : PRESETS[id].name)

const shapes = [
    {id: 'square', label: 'Square', title: 'Square cells, 8 neighbours', icon: 'M3 3h6v6H3zM11 3h6v6h-6zM3 11h6v6H3zM11 11h6v6h-6z'},
    {id: 'hex', label: 'Hex', title: 'Hexagonal cells, 6 neighbours', icon: 'M10 1.5l7.4 4.25v8.5L10 18.5l-7.4-4.25v-8.5z'},
    {id: 'tri', label: 'Triangle', title: 'Triangular cells, 12 neighbours', icon: 'M10 1.8l4.15 6.8h-8.3zM5.5 9.8l3.83 6.8H1.68zM14.5 9.8l3.82 6.8h-7.64zM6.18 9.58h7.65L10 16.2z'},
] as const

const minesLeft = computed(() => {
    void tick.value
    const b = game.value.board
    return b.mineCount - b.flagCount - b.openMines
})

const status = computed(() => {
    void tick.value
    const g = game.value
    if (g.phase === 'won') return {tone: 'won', text: `Cleared in ${fmtTime(g.elapsed())}`}
    if (g.phase === 'lost') {
        if (g.surrendered) return {tone: 'lost', text: 'You surrendered'}
        return {tone: 'lost', text: `Hit a mine after ${fmtTime(g.elapsed())}`}
    }
    if (g.phase === 'first_select') return {tone: 'idle', text: 'Your first click is always safe'}
    if (g.board.openCells === 0) {
        return {tone: 'idle', text: g.config.clickToFlag ? 'Right-click opens, left-click flags' : 'Click a cell to start'}
    }
    return {tone: 'idle', text: ''}
})

function fmtTime(s: number): string {
    if (s < 60) return `${s.toFixed(1)} s`
    const m = Math.floor(s / 60)
    return `${m}:${Math.floor(s % 60).toString().padStart(2, '0')}`
}

const timerText = computed(() => {
    const s = Math.floor(elapsed.value)
    return s < 1000 ? s.toString().padStart(3, '0') : '999'
})

// ---------------------------------------------------------------- sizing

const stage = useTemplateRef<HTMLElement>('stage')
const avail = ref({w: 800, h: 600})
let observer: ResizeObserver | null = null
onMounted(() => {
    observer = new ResizeObserver(([entry]) => {
        avail.value = {w: entry.contentRect.width, h: window.innerHeight}
    })
    if (stage.value) observer.observe(stage.value)
    window.addEventListener('keydown', globalKeys)
})
onBeforeUnmount(() => {
    observer?.disconnect()
    window.removeEventListener('keydown', globalKeys)
})

/** Board extent in cell widths: hex rows overlap by a quarter of a cell's height. */
const extent = computed(() => {
    const topo = game.value.board.topo
    if (topo.shape === 'tri') return {w: topo.cols2 / 2, h: (Math.sqrt(3) / 2) * topo.rows}
    if (topo.shape !== 'hex') return {w: topo.cols2 / 2, h: topo.rows}
    return {w: topo.cols2 / 2, h: (2 / Math.sqrt(3)) * (0.75 * topo.rows + 0.25)}
})

const cellSize = computed(() => {
    const {w: width, h: height} = extent.value
    const fitW = (avail.value.w - 12) / width
    const fitH = (avail.value.h - 170) / height
    // a triangle is half a cell wide, so it gets a larger side to stay as easy to hit
    const k = game.value.config.shape === 'tri' ? 1.5 : 1
    const fit = Math.floor(Math.min(fitW, Math.max(fitH, 22 * k), 46 * k))
    return Math.max(Math.round(14 * k), Math.round(fit * settings.zoom))
})

// ---------------------------------------------------------------- touch flag mode

const coarse = window.matchMedia?.('(pointer: coarse)').matches ?? false
const flagMode = ref(false)

// ---------------------------------------------------------------- keys

function globalKeys(e: KeyboardEvent) {
    const t = e.target as HTMLElement
    if (t.closest('input, select, textarea') || e.metaKey || e.ctrlKey || e.altKey) return
    if (e.key === 'n') session.newGame()
    else if (e.key === 'r') session.restartBoard()
    else if (e.key === '?') void session.showHint()
    else if (e.key === 'o') session.overlay.value = !session.overlay.value
}

const tab = ref<'assist' | 'lab' | 'settings' | 'history'>('assist')
const tabs = [
    {id: 'assist', label: 'Assist'},
    {id: 'lab', label: 'Solver lab'},
    {id: 'settings', label: 'Settings'},
    {id: 'history', label: 'History'},
] as const
</script>

<template>
  <div class="app">
    <header class="top">
      <h1 class="title">
        Minesweeper
      </h1>
      <nav
        class="levels"
        aria-label="Difficulty"
      >
        <button
          v-for="id in presetIds"
          :key="id"
          type="button"
          class="level"
          :aria-pressed="settings.preset === id"
          @click="settings.preset === id ? session.newGame() : (settings.preset = id)"
        >
          {{ presetName(id) }}
        </button>
      </nav>
      <nav
        class="levels shapes"
        aria-label="Cell shape"
      >
        <button
          v-for="sh in shapes"
          :key="sh.id"
          type="button"
          class="level shape"
          :aria-pressed="settings.shape === sh.id"
          :title="sh.title"
          @click="settings.shape = sh.id"
        >
          <svg
            viewBox="0 0 20 20"
            aria-hidden="true"
          >
            <path
              :d="sh.icon"
              fill="currentColor"
            />
          </svg>
          {{ sh.label }}
        </button>
      </nav>
    </header>

    <main class="layout">
      <section
        ref="stage"
        class="stage"
        aria-label="Game"
      >
        <div
          class="strip"
          :style="{'--board-w': `${Math.ceil(cellSize * extent.w) + 12}px`}"
        >
          <div
            class="readout"
            title="Mines left"
          >
            <svg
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
            </svg>
            <span class="digits">{{ minesLeft }}</span>
            <span class="sr-only">mines left</span>
          </div>
          <div class="strip-mid">
            <button
              type="button"
              class="btn primary"
              title="New game (N)"
              @click="session.newGame()"
            >
              New game
            </button>
            <button
              v-if="coarse && !game.config.clickToFlag"
              type="button"
              class="btn flagmode"
              :aria-pressed="flagMode"
              title="Tap to flag instead of open"
              @click="flagMode = !flagMode"
            >
              Flag mode
            </button>
          </div>
          <div
            class="readout"
            title="Time"
          >
            <svg
              viewBox="0 0 24 24"
              aria-hidden="true"
            >
              <circle
                cx="12"
                cy="13"
                r="8"
                fill="none"
                stroke="currentColor"
                stroke-width="2"
              />
              <path
                d="M12 9v4l2.5 2M10 2h4"
                stroke="currentColor"
                stroke-width="2"
                stroke-linecap="round"
              />
            </svg>
            <span class="digits">{{ timerText }}</span>
            <span class="sr-only">seconds</span>
          </div>
        </div>

        <div class="board-wrap">
          <GameBoard
            :session="session"
            :cell-size="cellSize"
            :flag-mode="flagMode"
          />
        </div>

        <div
          class="status"
          :class="status.tone"
          role="status"
        >
          <span>{{ status.text }}</span>
          <template v-if="game.over">
            <button
              type="button"
              class="btn"
              @click="session.restartBoard()"
            >
              Replay this board
            </button>
            <span
              v-if="session.assisted.value"
              class="muted"
            >Assisted: counts toward total wins only</span>
          </template>
        </div>

        <p class="stats">
          <span><b>{{ stats.won }}</b> won of <b>{{ stats.played }}</b> on {{ presetName(settings.preset) }}{{ settings.shape === 'square' ? '' : ` (${settings.shape === 'tri' ? 'triangles' : settings.shape})` }}</span>
          <span
            v-if="stats.assistedPlayed"
            title="All games on this difficulty, including ones played with hints, odds or autoplay"
          >With assists <b>{{ stats.won + stats.assistedWon }}</b> of <b>{{ stats.played + stats.assistedPlayed }}</b></span>
          <span v-if="stats.bestTime !== null">Best <b>{{ fmtTime(stats.bestTime) }}</b></span>
          <span v-if="stats.streak > 1">Streak <b>{{ stats.streak }}</b></span>
        </p>
      </section>

      <aside class="rail">
        <div
          class="tabs"
          role="tablist"
        >
          <button
            v-for="t in tabs"
            :id="`tab-${t.id}`"
            :key="t.id"
            type="button"
            role="tab"
            class="tab"
            :aria-selected="tab === t.id"
            :aria-controls="`panel-${t.id}`"
            @click="tab = t.id"
          >
            {{ t.label }}
          </button>
        </div>
        <div
          :id="`panel-${tab}`"
          class="panel"
          role="tabpanel"
          :aria-labelledby="`tab-${tab}`"
        >
          <AssistPanel
            v-if="tab === 'assist'"
            :session="session"
          />
          <LabPanel
            v-else-if="tab === 'lab'"
            :session="session"
          />
          <SettingsPanel
            v-else-if="tab === 'settings'"
            :session="session"
          />
          <HistoryPanel
            v-else
            :session="session"
          />
        </div>
      </aside>
    </main>

    <footer class="foot">
      <span>Keys: arrows move · Enter opens · F flags · C chords · N new game · R replay · ? hint · O odds</span>
      <a href="https://github.com/tmthyln/deepminesweeper">Based on deepminesweeper</a>
    </footer>
  </div>
</template>

<style scoped>
.app {
  min-height: 100vh;
  display: flex;
  flex-direction: column;
}

.top {
  display: flex;
  align-items: center;
  gap: 24px;
  flex-wrap: wrap;
  padding: 14px 24px;
  border-bottom: 1px solid var(--line);
}

.title {
  margin: 0;
  font-size: 1.45rem;
  font-weight: 800;
  letter-spacing: -0.03em;
  font-stretch: 85%;
}

.levels {
  display: flex;
  flex-wrap: wrap;
  gap: 2px;
  padding: 3px;
  background: var(--well);
  border-radius: 9px;
}

.level {
  border: 0;
  background: transparent;
  color: var(--ink-soft);
  font: inherit;
  font-weight: 600;
  font-size: 0.92rem;
  padding: 6px 12px;
  border-radius: 7px;
  cursor: pointer;
}

.shape {
  display: flex;
  align-items: center;
  gap: 6px;
}

.shape svg {
  width: 14px;
  height: 14px;
  opacity: 0.8;
}

.level:hover {
  color: var(--ink);
}

.level[aria-pressed="true"] {
  background: var(--tile);
  color: var(--tile-ink);
}

.layout {
  flex: 1;
  display: grid;
  grid-template-columns: minmax(0, 1fr) 340px;
  gap: 28px;
  padding: 22px 24px;
  align-items: start;
}

.stage {
  min-width: 0;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 12px;
}

.strip {
  /* as wide as the board, but never narrower than its controls or wider than the screen */
  width: max(var(--board-w), min(100%, 360px));
  max-width: 100%;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}

.strip-mid {
  display: flex;
  gap: 8px;
}

.strip-mid .btn {
  white-space: nowrap;
}

.readout {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 72px;
  font-size: 1.35rem;
  font-weight: 800;
  font-variant-numeric: tabular-nums;
  letter-spacing: -0.02em;
}

.readout:last-child {
  justify-content: flex-end;
}

.readout svg {
  width: 20px;
  height: 20px;
  color: var(--ink-soft);
}

.board-wrap {
  max-width: 100%;
  overflow-x: auto;
  padding-bottom: 4px;
}

.status {
  min-height: 2.1em;
  display: flex;
  align-items: center;
  gap: 12px;
  flex-wrap: wrap;
  justify-content: center;
  font-weight: 600;
}

.status.won > span:first-child {
  color: var(--safe-ink);
}

.status.lost > span:first-child {
  color: var(--blast);
}

.status.idle {
  color: var(--ink-soft);
  font-weight: 500;
}

.stats {
  margin: 0;
  display: flex;
  gap: 18px;
  flex-wrap: wrap;
  justify-content: center;
  color: var(--ink-soft);
  font-size: 0.92rem;
}

.stats b {
  color: var(--ink);
  font-variant-numeric: tabular-nums;
}

.rail {
  position: sticky;
  top: 16px;
  background: var(--panel);
  border: 1px solid var(--line);
  border-radius: 12px;
  overflow: hidden;
}

.tabs {
  display: flex;
  border-bottom: 1px solid var(--line);
}

.tab {
  flex: 1;
  border: 0;
  background: transparent;
  font: inherit;
  font-size: 0.9rem;
  font-weight: 600;
  color: var(--ink-soft);
  padding: 11px 4px 9px;
  border-bottom: 2px solid transparent;
  cursor: pointer;
}

.tab[aria-selected="true"] {
  color: var(--ink);
  border-bottom-color: var(--ink);
}

.panel {
  padding: 18px;
}

.foot {
  display: flex;
  justify-content: space-between;
  gap: 16px;
  flex-wrap: wrap;
  padding: 14px 24px 20px;
  color: var(--ink-soft);
  font-size: 0.82rem;
}

.foot a {
  color: inherit;
}

.muted {
  color: var(--ink-soft);
  font-weight: 500;
  font-size: 0.9rem;
}

@media (max-width: 960px) {
  .layout {
    grid-template-columns: minmax(0, 1fr);
    padding: 16px;
  }

  .rail {
    position: static;
  }

  .top {
    padding: 12px 16px;
    gap: 12px;
  }

  .readout {
    min-width: 0;
    font-size: 1.2rem;
  }

  .strip-mid .btn {
    padding: 7px 10px;
  }

  .levels {
    flex-wrap: nowrap;
    overflow-x: auto;
    max-width: 100%;
    scrollbar-width: none;
  }

  .level {
    white-space: nowrap;
  }

  .foot {
    padding: 12px 16px 18px;
  }
}
</style>
