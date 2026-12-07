/**
 * Main-thread side of the solver worker. Step/analyze requests share one worker; each
 * benchmark gets its own worker so it can be cancelled by terminating it.
 */
import {type HiddenBoardState} from '../engine/board'
import {type GameConfig} from '../engine/game'
import {type MineModel} from '../engine/seeders'
import {type AgentId} from './agents'
import {type AnalysisSummary, type Request, type Response, type WireOptions} from './protocol'
import {type BenchSummary, type SimResult} from './simulate'
import {type SweepRun, type SweepTask, sweepTasks} from './sweep'

type StepResponse = Extract<Response, {type: 'step'}>

function spawn(): Worker {
    return new Worker(new URL('./worker.ts', import.meta.url), {type: 'module'})
}

type DistributiveOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never

type Pending = {resolve: (r: Response) => void, reject: (e: Error) => void}

export class SolverClient {
    private worker: Worker | null = null
    private nextId = 1
    private pending = new Map<number, Pending>()

    private get w(): Worker {
        if (!this.worker) {
            this.worker = spawn()
            this.worker.onmessage = (e: MessageEvent<Response>) => {
                const p = this.pending.get(e.data.id)
                if (!p) return
                this.pending.delete(e.data.id)
                if (e.data.type === 'error') p.reject(new Error(e.data.message))
                else p.resolve(e.data)
            }
            this.worker.onerror = e => {
                for (const p of this.pending.values()) p.reject(new Error(e.message || 'solver worker failed'))
                this.pending.clear()
                this.worker?.terminate()
                this.worker = null
            }
        }
        return this.worker
    }

    private send<T extends Response>(req: DistributiveOmit<Request, 'id'>): Promise<T> {
        const id = this.nextId++
        return new Promise<T>((resolve, reject) => {
            this.pending.set(id, {resolve: r => resolve(r as T), reject})
            this.w.postMessage({...req, id})
        })
    }

    step(agent: AgentId, state: HiddenBoardState, mineModel: MineModel, totalMines: number, options?: WireOptions): Promise<StepResponse> {
        const seed = Math.floor(Math.random() * 2 ** 32)
        return this.send<StepResponse>({type: 'step', agent, state, mineModel, totalMines, seed, options})
    }

    async analyze(state: HiddenBoardState, mineModel: MineModel, totalMines: number): Promise<AnalysisSummary> {
        const r = await this.send<Extract<Response, {type: 'analyze'}>>({type: 'analyze', state, mineModel, totalMines})
        return r.analysis
    }

    dispose(): void {
        this.worker?.terminate()
        this.worker = null
        this.pending.clear()
    }
}

export interface BenchHandle {
    done: Promise<BenchSummary>
    cancel: () => void
}

export function runBenchmark(
    config: GameConfig, agent: AgentId, games: number, options: WireOptions | undefined,
    onProgress: (done: number, summary: BenchSummary) => void,
): BenchHandle {
    const worker = spawn()
    let cancel = () => {}
    const done = new Promise<BenchSummary>((resolve, reject) => {
        cancel = () => {
            worker.terminate()
            reject(new Error('cancelled'))
        }
        worker.onmessage = (e: MessageEvent<Response>) => {
            const r = e.data
            if (r.type === 'bench-progress') onProgress(r.done, r.summary)
            else if (r.type === 'bench-done') {
                worker.terminate()
                resolve(r.summary)
            } else if (r.type === 'error') {
                worker.terminate()
                reject(new Error(r.message))
            }
        }
        worker.onerror = e => {
            worker.terminate()
            reject(new Error(e.message))
        }
        const req: Request = {id: 1, type: 'bench', config, agent, games, startSeed: Math.floor(Math.random() * 1e9), options}
        worker.postMessage(req)
    })
    return {done, cancel}
}

/** Workers for a sweep: all cores but one (for the page), at most 12. */
export function sweepWorkers(): number {
    const cores = typeof navigator !== 'undefined' ? navigator.hardwareConcurrency || 4 : 4
    return Math.max(1, Math.min(12, cores - 1))
}

export interface SweepHandle {
    done: Promise<void>
    cancel: () => void
}

/**
 * Runs a sweep's tasks on a pool of workers; each worker takes the next task when it finishes
 * one. `onResults` gets every batch of finished games as it arrives. Cancelling terminates
 * the workers (results already delivered stay).
 */
export function runSweep(
    run: SweepRun, workers: number,
    onResults: (task: SweepTask, first: number, results: SimResult[]) => void,
): SweepHandle {
    const {spec, points} = run
    const tasks = sweepTasks(points.length, spec.agents.length, spec.games, workers)
    const pool: Worker[] = []
    let cancel = () => {}
    const done = new Promise<void>((resolve, reject) => {
        let next = 0, active = 0, failed = false
        const stopAll = () => pool.forEach(w => w.terminate())
        cancel = () => {
            failed = true
            stopAll()
            reject(new Error('cancelled'))
        }
        const fail = (message: string) => {
            if (failed) return
            failed = true
            stopAll()
            reject(new Error(message))
        }
        const feed = (w: Worker) => {
            if (failed) return
            if (next >= tasks.length) {
                w.terminate()
                if (--active === 0) resolve()
                return
            }
            const id = next++
            const t = tasks[id]
            const a = spec.agents[t.agent]
            const req: Request = {
                id, type: 'sims', config: points[t.point].config, agent: a.agent, options: a.options,
                games: t.count, startSeed: spec.startSeed + t.first,
            }
            w.postMessage(req)
        }
        const n = Math.max(1, Math.min(workers, tasks.length))
        if (!tasks.length) resolve()
        for (let k = 0; k < n; k++) {
            const w = spawn()
            pool.push(w)
            active++
            w.onmessage = (e: MessageEvent<Response>) => {
                const r = e.data
                if (r.type === 'sims-progress' || r.type === 'sims-done') {
                    const t = tasks[r.id]
                    onResults(t, t.first + r.first, r.results)
                    if (r.type === 'sims-done') feed(w)
                } else if (r.type === 'error') fail(r.message)
            }
            w.onerror = e => fail(e.message || 'sweep worker failed')
            feed(w)
        }
    })
    return {done, cancel}
}
