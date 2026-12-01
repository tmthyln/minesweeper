<script setup lang="ts">
import {onBeforeUnmount, ref} from 'vue'
import {type GameSession} from '../composables/useGame'
import {describeConfig} from '../engine/presets'
import {type AgentId} from '../solver/agents'
import {type AnalyzeOptions} from '../solver/analyze'
import {type BenchHandle, runBenchmark} from '../solver/client'
import {type BenchSummary} from '../solver/simulate'

const props = defineProps<{session: GameSession}>()
const {config} = props.session

interface Tier {
    id: string
    name: string
    agent: AgentId
    options?: Partial<AnalyzeOptions>
}

const tiers: Tier[] = [
    {id: 'strategic', name: 'Original rules (never guesses)', agent: 'strategic'},
    {id: 'trivial', name: 'Original rules + guessing', agent: 'solver', options: {level: 'trivial'}},
    {id: 'pair', name: '+ pair rule', agent: 'solver', options: {level: 'pair'}},
    {id: 'exact', name: '+ exact odds (full solver)', agent: 'solver', options: {level: 'exact'}},
    {id: 'random', name: 'Random clicks', agent: 'random'},
]

interface Row {
    tier: Tier
    board: string
    done: number
    total: number
    summary: BenchSummary | null
    running: boolean
    error?: string
}

const games = ref(200)
const rows = ref<Row[]>([])
const handles = new Map<Row, BenchHandle>()

function run(tier: Tier) {
    const row: Row = {tier, board: describeConfig(config.value), done: 0, total: games.value, summary: null, running: true}
    rows.value = [row, ...rows.value].slice(0, 12)
    const live = rows.value[0]
    const h = runBenchmark(config.value, tier.agent, games.value, tier.options, (done, summary) => {
        live.done = done
        live.summary = summary
    })
    handles.set(live, h)
    h.done.then(summary => {
        live.summary = summary
        live.done = live.total
    }).catch((e: Error) => {
        live.error = e.message === 'cancelled' ? 'Stopped' : e.message
    }).finally(() => {
        live.running = false
        handles.delete(live)
    })
}

function runAll() {
    // newest results are listed first, so start the last tier first to read top-down
    for (const t of tiers.slice(0, 4).reverse()) run(t)
}

function stop(row: Row) {
    handles.get(row)?.cancel()
}

onBeforeUnmount(() => {
    for (const h of handles.values()) h.cancel()
})

const pct = (v: number) => `${(v * 100).toFixed(1)}%`
</script>

<template>
  <div class="stack">
    <section>
      <h2>Compare solvers</h2>
      <p class="fine">
        Plays games in the background on the current board size ({{ describeConfig(config) }})
        and measures how often each set of rules wins. Each tier adds one rule to the one above it.
      </p>
      <label class="field">
        <span>Games per run</span>
        <select v-model.number="games">
          <option :value="50">50</option>
          <option :value="200">200</option>
          <option :value="1000">1,000</option>
          <option :value="5000">5,000</option>
        </select>
      </label>
      <div class="tier-list">
        <div
          v-for="t in tiers"
          :key="t.id"
          class="tier"
        >
          <span>{{ t.name }}</span>
          <button
            type="button"
            class="btn small"
            @click="run(t)"
          >
            Run
          </button>
        </div>
      </div>
      <div class="row">
        <button
          type="button"
          class="btn primary"
          @click="runAll"
        >
          Run all four rule tiers
        </button>
      </div>
    </section>

    <section v-if="rows.length">
      <h2>Results</h2>
      <div class="results">
        <div
          v-for="(r, k) in rows"
          :key="k"
          class="result"
        >
          <div class="result-head">
            <b>{{ r.tier.name }}</b>
            <button
              v-if="r.running"
              type="button"
              class="btn small"
              @click="stop(r)"
            >
              Stop
            </button>
          </div>
          <div class="fine">
            {{ r.board }}
          </div>
          <progress
            v-if="r.running"
            :value="r.done"
            :max="r.total"
          />
          <p
            v-if="r.error"
            class="fine"
          >
            {{ r.error }} after {{ r.done }} games.
          </p>
          <dl
            v-if="r.summary"
            class="metrics"
          >
            <div>
              <dt>Won</dt>
              <dd>{{ pct(r.summary.winRate) }}</dd>
            </div>
            <div>
              <dt>Board cleared</dt>
              <dd>{{ pct(r.summary.meanProgress) }}</dd>
            </div>
            <div>
              <dt>Stuck</dt>
              <dd>{{ pct(r.summary.stuck / Math.max(1, r.summary.games)) }}</dd>
            </div>
            <div>
              <dt>Guesses / game</dt>
              <dd>{{ r.summary.meanGuesses.toFixed(1) }}</dd>
            </div>
            <div>
              <dt>Time / move</dt>
              <dd>{{ r.summary.meanStepMs.toFixed(2) }} ms</dd>
            </div>
            <div>
              <dt>Games</dt>
              <dd>{{ r.summary.games }}</dd>
            </div>
          </dl>
        </div>
      </div>
    </section>
  </div>
</template>

<style scoped>
.tier-list {
  display: grid;
  gap: 6px;
  margin: 10px 0;
}

.tier {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 8px;
  font-size: 0.92rem;
}

.results {
  display: grid;
  gap: 12px;
}

.result {
  border-top: 1px solid var(--line);
  padding-top: 10px;
}

.result-head {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 8px;
}

progress {
  width: 100%;
  height: 6px;
  accent-color: var(--tile);
}

.metrics {
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  gap: 8px 12px;
  margin: 8px 0 0;
}

.metrics dt {
  font-size: 0.78rem;
  color: var(--ink-soft);
}

.metrics dd {
  margin: 0;
  font-weight: 700;
  font-variant-numeric: tabular-nums;
}
</style>
