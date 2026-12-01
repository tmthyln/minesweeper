<script setup lang="ts">
import {computed} from 'vue'
import {type GameSession} from '../composables/useGame'
import {AGENTS, type AgentId} from '../solver/agents'

const props = defineProps<{session: GameSession}>()
const s = props.session
const {autoplay, overlay, hint, game, lastAgent} = s

const hintText = computed(() => {
    const h = hint.value
    if (!h) return ''
    const {width} = game.value.config
    const where = `column ${(h.cell % width) + 1}, row ${Math.floor(h.cell / width) + 1}`
    if (h.kind === 'safe') return `Safe to open: ${where}.`
    if (h.kind === 'mine') return `Certain mine at ${where}. Flag it.`
    return `Nothing is certain. The safest cell is ${where}, with a ${(h.probability * 100).toFixed(1)}% chance of a mine.`
})

const ruleNames: Record<string, string> = {
    flag_all_obvious: 'flagged obvious mines',
    superchord_once: 'opened around satisfied numbers',
    make_random_decision: 'probability decision',
    choose_random: 'random pick',
    trivial: 'number fully satisfied',
    pair: 'two numbers combined',
    enumeration: 'counted every arrangement',
    guess: 'guessed the safest cell',
    opening: 'opening click',
    stuck: 'no rule applies, waiting for you',
    none: 'nothing to do',
}

const agentText = computed(() => {
    const a = lastAgent.value
    if (!a) return ''
    const name = ruleNames[a.rule] ?? a.rule
    return a.rule === 'guess' ? `${name} (${(a.risk * 100).toFixed(1)}% risk)` : name
})

function pickAgent(id: AgentId) {
    autoplay.agent = id
    autoplay.intervalMs = AGENTS[id].intervalMs
}

// Finer steps at the fast end; 0 waits only for the solver and the redraw.
const SPEEDS = [0, 5, 10, 20, 40, 75, 100, 150, 200, 300, 400, 600, 800, 1000, 1500]
const speedIndex = computed({
    get: () => {
        const i = SPEEDS.findIndex(v => v >= autoplay.intervalMs)
        return i < 0 ? SPEEDS.length - 1 : i
    },
    set: (i: number) => { autoplay.intervalMs = SPEEDS[i] },
})
const speedLabel = computed(() => {
    const ms = autoplay.intervalMs
    if (ms === 0) return 'Move as fast as possible'
    return `Move every ${ms >= 1000 ? `${(ms / 1000).toFixed(1)} s` : `${ms} ms`}`
})
</script>

<template>
  <div class="stack">
    <section>
      <h2>Hints</h2>
      <div class="row">
        <button
          type="button"
          class="btn"
          :disabled="game.over"
          @click="s.showHint()"
        >
          Show a hint
        </button>
        <label class="switch">
          <input
            v-model="overlay"
            type="checkbox"
          >
          <span>Show mine odds</span>
        </label>
      </div>
      <p
        v-if="hintText"
        class="note"
        role="status"
      >
        {{ hintText }}
      </p>
      <p class="fine">
        Odds come from the solver, which counts every arrangement of mines that fits the numbers.
        Games where you use hints, odds or autoplay count only toward your total wins, not your record or best time.
      </p>
    </section>

    <section>
      <h2>Autoplay</h2>
      <div
        class="agents"
        role="radiogroup"
        aria-label="Agent"
      >
        <label
          v-for="a in AGENTS"
          :key="a.id"
          class="agent"
        >
          <input
            type="radio"
            name="agent"
            :checked="autoplay.agent === a.id"
            :disabled="autoplay.running"
            @change="pickAgent(a.id)"
          >
          <span>
            <b>{{ a.name }}</b>
            <small>{{ a.description }}</small>
          </span>
        </label>
      </div>
      <label class="field">
        <span>{{ speedLabel }}</span>
        <input
          v-model.number="speedIndex"
          type="range"
          min="0"
          :max="SPEEDS.length - 1"
          step="1"
          :aria-valuetext="speedLabel"
        >
      </label>
      <label class="switch">
        <input
          v-model="autoplay.autoRestart"
          type="checkbox"
        >
        <span>Start a new game after each one</span>
      </label>
      <div class="row">
        <button
          v-if="!autoplay.running"
          type="button"
          class="btn primary"
          @click="s.startAutoplay()"
        >
          Start autoplay
        </button>
        <button
          v-else
          type="button"
          class="btn"
          @click="s.stopAutoplay()"
        >
          Stop autoplay
        </button>
      </div>
      <p
        v-if="agentText"
        class="note"
      >
        Last move: {{ agentText }}
      </p>
      <p
        v-if="autoplay.session.played"
        class="note"
      >
        This session: {{ autoplay.session.won }} won of {{ autoplay.session.played }}
        ({{ ((autoplay.session.won / autoplay.session.played) * 100).toFixed(0) }}%)
      </p>
      <p class="fine">
        You can keep playing while an agent runs, as in the original game.
      </p>
    </section>
  </div>
</template>
