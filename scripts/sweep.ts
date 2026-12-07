/**
 * Headless density sweep (issue #5) for large runs, one worker thread per core:
 *
 *   npm run sweep -- --preset expert --shape square --from 0.1 --to 0.25 --step 0.01 --games 1000
 *   npm run sweep -- --preset beginner --mines 6,8,10,12,14 --agents pair,exact --out runs/beginner
 *
 * Options: --preset beginner|intermediate|expert|classic (default intermediate),
 * --shape square|hex|tri, --width/--height/--radius to resize, --from/--to/--step (densities as
 * fractions) or --mines (a list of counts), --agents (strategic,trivial,pair,exact,random;
 * default the first four), --games per point (default 200), --seed, --workers, and --out (a path
 * prefix: writes <out>.csv and <out>.json).
 */
import {mkdirSync, writeFileSync} from 'node:fs'
import {availableParallelism} from 'node:os'
import {dirname} from 'node:path'
import {parseArgs} from 'node:util'
import {isMainThread, parentPort, Worker} from 'node:worker_threads'
import {type GameConfig} from '../src/engine/game.ts'
import {clampConfig, describeConfig, presetConfig, PRESETS} from '../src/engine/presets.ts'
import {type Shape} from '../src/engine/topology.ts'
import {type AgentId} from '../src/solver/agents.ts'
import {type WireOptions} from '../src/solver/protocol.ts'
import {simulate} from '../src/solver/simulate.ts'
import {newRun, record, SWEEP_AGENTS, type SweepAxis, sweepCsv, sweepJson, sweepRows, type SweepTask, sweepTasks} from '../src/solver/sweep.ts'

interface Job {
    config: GameConfig
    agent: AgentId
    options?: WireOptions
    startSeed: number
    games: number
}

if (!isMainThread) {
    const port = parentPort!
    port.on('message', (job: Job) => {
        const results = Array.from({length: job.games}, (_, k) => simulate(job.config, job.startSeed + k, job.agent, {options: job.options}))
        port.postMessage(results)
    })
} else {
    await main()
}

async function main() {
    const {values: a} = parseArgs({
        options: {
            preset: {type: 'string', default: 'intermediate'},
            shape: {type: 'string', default: 'square'},
            width: {type: 'string'},
            height: {type: 'string'},
            radius: {type: 'string'},
            from: {type: 'string', default: '0.05'},
            to: {type: 'string', default: '0.3'},
            step: {type: 'string', default: '0.025'},
            mines: {type: 'string'},
            agents: {type: 'string', default: 'strategic,trivial,pair,exact'},
            games: {type: 'string', default: '200'},
            seed: {type: 'string', default: '1'},
            workers: {type: 'string', default: String(Math.max(1, availableParallelism() - 1))},
            out: {type: 'string'},
        },
    })
    if (!(a.preset in PRESETS)) throw new Error(`unknown preset ${a.preset}`)
    let config = presetConfig(a.preset as keyof typeof PRESETS, a.shape as Shape)
    if (a.width) config.width = Number(a.width)
    if (a.height) config.height = Number(a.height)
    if (a.radius) config.radius = Number(a.radius)
    config = clampConfig(config)

    const axis: SweepAxis = a.mines
        ? {kind: 'mines', counts: a.mines.split(',').map(Number)}
        : {kind: 'density', from: Number(a.from), to: Number(a.to), step: Number(a.step)}
    const agents = a.agents.split(',').map(id => {
        const found = SWEEP_AGENTS.find(s => s.id === id)
        if (!found) throw new Error(`unknown agent ${id} (one of ${SWEEP_AGENTS.map(s => s.id).join(', ')})`)
        return found
    })
    const run = newRun({config, axis, agents, games: Number(a.games), startSeed: Number(a.seed)})
    const workers = Math.max(1, Number(a.workers))
    const tasks = sweepTasks(run.points.length, agents.length, run.spec.games, workers)
    const total = run.points.length * agents.length * run.spec.games
    console.error(`${describeConfig(config)}: ${run.points.length} points x ${agents.length} agents x ${run.spec.games} games on ${workers} threads`)

    let next = 0, done = 0, shown = 0
    const t0 = performance.now()
    const pool = Array.from({length: Math.min(workers, tasks.length)}, () => new Worker(new URL(import.meta.url), {execArgv: process.execArgv}))
    await Promise.all(pool.map(w => new Promise<void>((resolve, reject) => {
        let current: SweepTask | null = null
        const feed = () => {
            if (next >= tasks.length) {
                void w.terminate().then(() => resolve())
                return
            }
            current = tasks[next++]
            const ag = agents[current.agent]
            const job: Job = {config: run.points[current.point].config, agent: ag.agent, options: ag.options, startSeed: run.spec.startSeed + current.first, games: current.count}
            w.postMessage(job)
        }
        w.on('message', (results: Parameters<typeof record>[3]) => {
            record(run, current!, current!.first, results)
            done += results.length
            if (process.stderr.isTTY && performance.now() - shown > 500) {
                shown = performance.now()
                process.stderr.write(`\r${done} / ${total} games, ${((shown - t0) / 1000).toFixed(0)} s`)
            }
            feed()
        })
        w.on('error', reject)
        feed()
    })))
    run.finishedAt = Date.now()
    if (process.stderr.isTTY) process.stderr.write('\r')
    console.error(`${total} games in ${((performance.now() - t0) / 1000).toFixed(1)} s`)

    const rows = sweepRows(run)
    console.table(rows.map(r => ({
        agent: r.agent, density: `${(100 * r.density).toFixed(1)}%`, mines: r.mines ?? '',
        'win %': +(100 * r.winRate).toFixed(1), '95% CI': `${(100 * r.winLow).toFixed(1)}-${(100 * r.winHigh).toFixed(1)}`,
        'cleared %': +(100 * r.cleared).toFixed(1), 'guesses/game': +r.guessesPerGame.toFixed(2),
    })))
    if (a.out) {
        mkdirSync(dirname(a.out), {recursive: true})
        writeFileSync(`${a.out}.csv`, sweepCsv(run))
        writeFileSync(`${a.out}.json`, sweepJson(run))
        console.error(`wrote ${a.out}.csv and ${a.out}.json`)
    }
}
