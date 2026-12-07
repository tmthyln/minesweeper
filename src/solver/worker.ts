/// <reference lib="webworker" />
/**
 * Solver Web Worker: agents, analysis and benchmarks run off the main thread so the board
 * stays responsive however long a search takes.
 */
import {mulberry32} from '../engine/rng'
import {agentStep} from './agents'
import {type Analysis, analyze} from './analyze'
import {type AnalysisSummary, type Request, type Response} from './protocol'
import {type SimResult, simulate, summarize} from './simulate'

const ctx = self as unknown as DedicatedWorkerGlobalScope

function summary(a: Analysis): AnalysisSummary {
    return {
        safe: a.safe, mines: a.mines, probability: a.probability, guess: a.guess,
        guessProbability: a.guessProbability, rule: a.stats.rule, exact: a.stats.exact, ms: a.stats.ms,
    }
}

function post(msg: Response) {
    const transfer: Transferable[] = []
    if ((msg.type === 'step' || msg.type === 'analyze') && msg.analysis?.probability) transfer.push(msg.analysis.probability.buffer)
    ctx.postMessage(msg, transfer)
}

ctx.onmessage = (e: MessageEvent<Request>) => {
    const req = e.data
    try {
        switch (req.type) {
            case 'step': {
                const s = agentStep(req.agent, req.state, {
                    mineModel: req.mineModel, totalMines: req.totalMines, rng: mulberry32(req.seed), options: req.options,
                })
                post({id: req.id, type: 'step', actions: s.actions, rule: s.rule, risk: s.risk, analysis: s.analysis ? summary(s.analysis) : null})
                break
            }
            case 'analyze': {
                const a = analyze(req.state, {mineModel: req.mineModel, totalMines: req.totalMines, probabilities: true})
                post({id: req.id, type: 'analyze', analysis: summary(a)})
                break
            }
            case 'bench': {
                const results: SimResult[] = []
                let lastPost = performance.now()
                for (let k = 0; k < req.games; k++) {
                    results.push(simulate(req.config, req.startSeed + k, req.agent, {options: req.options}))
                    if (performance.now() - lastPost > 150) {
                        post({id: req.id, type: 'bench-progress', done: k + 1, summary: summarize(results)})
                        lastPost = performance.now()
                    }
                }
                post({id: req.id, type: 'bench-done', summary: summarize(results)})
                break
            }
            case 'sims': {
                let batch: SimResult[] = [], first = 0, lastPost = performance.now()
                for (let k = 0; k < req.games; k++) {
                    batch.push(simulate(req.config, req.startSeed + k, req.agent, {options: req.options}))
                    if (performance.now() - lastPost > 250 && k + 1 < req.games) {
                        post({id: req.id, type: 'sims-progress', first, results: batch})
                        first = k + 1
                        batch = []
                        lastPost = performance.now()
                    }
                }
                post({id: req.id, type: 'sims-done', first, results: batch})
                break
            }
        }
    } catch (err) {
        post({id: req.id, type: 'error', message: err instanceof Error ? err.message : String(err)})
    }
}
