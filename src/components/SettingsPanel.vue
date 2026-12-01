<script setup lang="ts">
import {computed, reactive, watch} from 'vue'
import {type GameSession} from '../composables/useGame'
import {type GameConfig, type SuperchordMode} from '../engine/game'
import {clampConfig} from '../engine/presets'

const props = defineProps<{session: GameSession}>()
const {settings, config} = props.session

function setControl<K extends 'clickToFlag' | 'superchord' | 'doubleClickTime'>(key: K, value: GameConfig[K]) {
    const current = settings.controls[settings.preset] ?? {}
    settings.controls[settings.preset] = {...current, [key]: value}
}

function resetControls() {
    delete settings.controls[settings.preset]
}

// custom board draft; applied on "Start custom game"
const draft = reactive({
    width: settings.custom.width,
    height: settings.custom.height,
    kind: settings.custom.mineModel.kind,
    mines: settings.custom.mineModel.kind === 'count' ? settings.custom.mineModel.mines : 40,
    density: settings.custom.mineModel.kind === 'density' ? Math.round(settings.custom.mineModel.probability * 100) : 20,
    goodFirstSelect: settings.custom.goodFirstSelect,
    forgiveness: settings.custom.forgiveness,
})

watch(() => settings.preset, p => {
    if (p !== 'custom') return
    Object.assign(draft, {width: settings.custom.width, height: settings.custom.height})
})

const draftConfig = computed<GameConfig>(() => clampConfig({
    ...settings.custom,
    width: draft.width,
    height: draft.height,
    mineModel: draft.kind === 'count' ? {kind: 'count', mines: draft.mines} : {kind: 'density', probability: draft.density / 100},
    goodFirstSelect: draft.goodFirstSelect,
    forgiveness: draft.forgiveness,
}))

function applyCustom() {
    settings.custom = draftConfig.value
    if (settings.preset !== 'custom') settings.preset = 'custom'
    else props.session.newGame()
}

const superchordOptions: {value: SuperchordMode, label: string}[] = [
    {value: 'none', label: 'Off'},
    {value: 'auto', label: 'After every move'},
    {value: 'keyup', label: 'On any key release'},
]
</script>

<template>
  <div class="stack">
    <section>
      <h2>Controls</h2>
      <p class="fine">
        Saved separately for each difficulty.
      </p>
      <label class="switch">
        <input
          type="checkbox"
          :checked="config.clickToFlag"
          @change="setControl('clickToFlag', ($event.target as HTMLInputElement).checked)"
        >
        <span>Left-click flags, right-click opens (original layout)</span>
      </label>
      <label class="field">
        <span>Superchord: open around every satisfied number at once</span>
        <select
          :value="config.superchord"
          @change="setControl('superchord', ($event.target as HTMLSelectElement).value as SuperchordMode)"
        >
          <option
            v-for="o in superchordOptions"
            :key="o.value"
            :value="o.value"
          >{{ o.label }}</option>
        </select>
      </label>
      <label class="field">
        <span>Double-click to chord within {{ config.doubleClickTime }} ms</span>
        <input
          type="range"
          min="150"
          max="800"
          step="10"
          :value="config.doubleClickTime"
          @input="setControl('doubleClickTime', Number(($event.target as HTMLInputElement).value))"
        >
      </label>
      <label class="field">
        <span>Board zoom {{ Math.round(settings.zoom * 100) }}%</span>
        <input
          v-model.number="settings.zoom"
          type="range"
          min="0.5"
          max="1.6"
          step="0.05"
        >
      </label>
      <div class="row">
        <button
          type="button"
          class="btn small"
          @click="resetControls"
        >
          Reset controls
        </button>
      </div>
    </section>

    <section>
      <h2>Custom board</h2>
      <div class="grid2">
        <label class="field">
          <span>Width</span>
          <input
            v-model.number="draft.width"
            type="number"
            min="2"
            max="100"
          >
        </label>
        <label class="field">
          <span>Height</span>
          <input
            v-model.number="draft.height"
            type="number"
            min="2"
            max="100"
          >
        </label>
      </div>
      <div
        class="row"
        role="radiogroup"
        aria-label="Mine placement"
      >
        <label class="switch">
          <input
            v-model="draft.kind"
            type="radio"
            value="count"
          >
          <span>Exact count</span>
        </label>
        <label class="switch">
          <input
            v-model="draft.kind"
            type="radio"
            value="density"
          >
          <span>Density</span>
        </label>
      </div>
      <label
        v-if="draft.kind === 'count'"
        class="field"
      >
        <span>Mines</span>
        <input
          v-model.number="draft.mines"
          type="number"
          min="1"
        >
      </label>
      <label
        v-else
        class="field"
      >
        <span>Each cell is a mine with {{ draft.density }}% chance</span>
        <input
          v-model.number="draft.density"
          type="range"
          min="1"
          max="60"
        >
      </label>
      <label class="switch">
        <input
          v-model="draft.goodFirstSelect"
          type="checkbox"
        >
        <span>First click opens an empty area</span>
      </label>
      <label class="field">
        <span>Forgiveness: mines you can open before losing</span>
        <input
          v-model.number="draft.forgiveness"
          type="number"
          min="0"
          max="99"
        >
      </label>
      <div class="row">
        <button
          type="button"
          class="btn primary"
          @click="applyCustom"
        >
          Start custom game
        </button>
      </div>
    </section>
  </div>
</template>

<style scoped>
.grid2 {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 10px;
}
</style>
