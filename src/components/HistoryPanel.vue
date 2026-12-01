<script setup lang="ts">
import {ref} from 'vue'
import {type GameSession} from '../composables/useGame'
import {describeConfig} from '../engine/presets'

const props = defineProps<{session: GameSession}>()
const {history, game} = props.session
const copied = ref(false)

async function copyLink() {
    try {
        await navigator.clipboard.writeText(props.session.shareUrl())
        copied.value = true
        setTimeout(() => (copied.value = false), 1800)
    } catch {
        window.prompt('Copy this link', props.session.shareUrl())
    }
}

const when = (t: number) => new Date(t).toLocaleString(undefined, {month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit'})
</script>

<template>
  <div class="stack">
    <section>
      <h2>This board</h2>
      <p class="fine">
        Board #{{ game.seed }}: anyone with the link gets the same mines.
      </p>
      <div class="row">
        <button
          type="button"
          class="btn"
          @click="copyLink"
        >
          {{ copied ? 'Link copied' : 'Copy link to this board' }}
        </button>
      </div>
    </section>

    <section>
      <h2>Recent games</h2>
      <p
        v-if="!history.length"
        class="fine"
      >
        Finished games appear here. You can download any of them as JSON with the full mine, open and flag layout.
      </p>
      <ul class="games">
        <li
          v-for="h in history"
          :key="h.at"
        >
          <span
            class="dot"
            :class="h.outcome"
            aria-hidden="true"
          />
          <span class="what">
            <b>{{ h.outcome === 'won' ? 'Won' : 'Lost' }}</b> in {{ h.seconds.toFixed(1) }} s
            <small>{{ describeConfig(h.config) }} · {{ when(h.at) }}{{ h.assisted ? ' · assisted' : '' }}</small>
          </span>
          <button
            type="button"
            class="btn small"
            @click="session.exportGame(h)"
          >
            Download
          </button>
        </li>
      </ul>
    </section>
  </div>
</template>

<style scoped>
.games {
  list-style: none;
  margin: 0;
  padding: 0;
  display: grid;
  gap: 8px;
}

.games li {
  display: flex;
  align-items: center;
  gap: 10px;
}

.what {
  flex: 1;
  display: flex;
  flex-direction: column;
  font-size: 0.92rem;
}

.what small {
  color: var(--ink-soft);
}

.dot {
  width: 9px;
  height: 9px;
  border-radius: 50%;
}

.dot.won { background: var(--safe); }
.dot.lost { background: var(--blast); }
</style>
