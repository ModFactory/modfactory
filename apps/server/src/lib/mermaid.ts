/**
 * Mermaid analysis for diagrams the developer's AI saves: does it parse, and what's in it
 * (flowchart nodes, sequence messages, journey tasks)? The parsing runs in a worker
 * thread, started on first use and kept for later calls.
 */
import fs from 'node:fs'
import { fileURLToPath } from 'node:url'
import { Worker } from 'node:worker_threads'

export type MermaidModel =
  | { ok: false; error: string }
  | {
      ok: true
      /** Mermaid's diagram type: "journey", "flowchart-v2", "sequence"... */
      type: string
      /** Keys of any config set inside the diagram (%%{init}%% or frontmatter). */
      configKeys: string[]
      nodes?: { id: string; label: string; classes: string[]; styles: string[] }[]
      subgraphs?: { id: string; title: string; nodes: string[] }[]
      classDefs?: { name: string; styles: string[] }[]
      messages?: { from: string; to: string; text: string }[]
      /** Background colors of sequence `rect` blocks. */
      rects?: string[]
      tasks?: { section: string; task: string; score: number }[]
    }

const TIMEOUT_MS = 10_000

let worker: Worker | null = null
let ready: Promise<void> | null = null
let nextId = 1
const pending = new Map<number, (model: MermaidModel) => void>()

/** src/lib/mermaid-worker.ts when run from source; dist/mermaid-worker.js when built. */
function workerFile(): URL {
  for (const name of ['./mermaid-worker.ts', './mermaid-worker.js']) {
    const url = new URL(name, import.meta.url)
    if (fs.existsSync(fileURLToPath(url))) return url
  }
  throw new Error('Could not find the Mermaid worker next to the server code.')
}

function start() {
  const w = new Worker(workerFile())
  worker = w
  ready = new Promise((resolve, reject) => {
    w.once('error', reject)
    w.on('message', (msg: { ready?: boolean; id?: number; model?: MermaidModel }) => {
      if (msg.ready) return resolve()
      if (msg.id === undefined || !msg.model) return
      pending.get(msg.id)?.(msg.model)
      pending.delete(msg.id)
    })
  })
  w.on('error', (err) => fail(`The Mermaid checker crashed: ${err.message}`))
  w.on('exit', () => {
    if (worker !== w) return
    worker = ready = null
    fail('The Mermaid checker stopped. Call save_diagram again.')
  })
  w.unref()
}

function fail(error: string) {
  for (const resolve of pending.values()) resolve({ ok: false, error })
  pending.clear()
}

export async function analyzeMermaid(source: string): Promise<MermaidModel> {
  if (!worker) start()
  await ready
  const w = worker
  if (!w) return { ok: false, error: 'The Mermaid checker is not running. Try again.' }
  const id = nextId++
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      pending.delete(id)
      // A diagram that hangs the parser would hang every later one: start a fresh worker.
      void w.terminate()
      resolve({
        ok: false,
        error: `Mermaid took over ${TIMEOUT_MS / 1000}s to parse this diagram.`,
      })
    }, TIMEOUT_MS)
    pending.set(id, (model) => {
      clearTimeout(timer)
      resolve(model)
    })
    w.postMessage({ id, source })
  })
}
