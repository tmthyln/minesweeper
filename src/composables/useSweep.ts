/**
 * The Solver lab's density sweep. State lives at module level so a sweep keeps running (and
 * its chart stays) while other tabs are open. Results last until the page is reloaded;
 * saving them is part of issue #6.
 */
import {ref, shallowRef} from 'vue'
import {runSweep, type SweepHandle, sweepWorkers} from '../solver/client'
import {newRun, record, type SweepRun, type SweepSpec} from '../solver/sweep'

const run = shallowRef<SweepRun | null>(null)
/** Bumped on every batch of results (the run's cells are updated in place). */
const tick = ref(0)
const running = ref(false)
const error = ref<string | null>(null)
let handle: SweepHandle | null = null

function start(spec: SweepSpec): void {
    stop()
    const r = newRun(spec)
    run.value = r
    error.value = null
    running.value = true
    tick.value++
    let h: SweepHandle
    try {
        h = runSweep(r, sweepWorkers(), (task, first, results) => {
            record(r, task, first, results)
            tick.value++
        })
    } catch (e) {
        error.value = e instanceof Error ? e.message : String(e)
        running.value = false
        return
    }
    handle = h
    h.done.then(() => {
        r.finishedAt = Date.now()
    }).catch((e: Error) => {
        if (handle === h) error.value = e.message === 'cancelled' ? 'Stopped' : e.message
    }).finally(() => {
        if (handle !== h) return
        handle = null
        running.value = false
        tick.value++
    })
}

function stop(): void {
    handle?.cancel()
}

export function useSweep() {
    return {run, tick, running, error, start, stop}
}
