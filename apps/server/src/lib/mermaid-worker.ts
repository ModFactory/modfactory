/**
 * Parses Mermaid in a worker thread with Mermaid's own parser, the one the console renders
 * with. Mermaid needs a DOM, so this thread gets a jsdom window; the main thread never
 * sees it (transformers.js, for one, decides it's in a browser if `window` exists).
 *
 * Message in: { id, source }. Message out: { id, model } (see MermaidModel in mermaid.ts).
 */
import { parentPort } from 'node:worker_threads'
import { JSDOM } from 'jsdom'

const { window } = new JSDOM('')
Object.assign(globalThis, { window, document: window.document })
const { default: mermaid } = await import('mermaid')

type Styles = { styles?: string[]; textStyles?: string[] }

async function analyze(source: string) {
  try {
    const parsed = await mermaid.parse(source)
    if (!parsed) return { ok: false, error: 'Mermaid could not parse this diagram.' }
    const diagram = await mermaid.mermaidAPI.getDiagramFromText(source)
    // biome-ignore lint/suspicious/noExplicitAny: each diagram type has its own db shape
    const db = diagram.db as any
    const config = (parsed.config ?? {}) as Record<string, unknown>
    const base = { ok: true, type: diagram.type, configKeys: Object.keys(config) }

    if (diagram.type.startsWith('flowchart')) {
      const vertices = [...(db.getVertices() as Map<string, Record<string, unknown>>).values()]
      const classes = [...(db.getClasses() as Map<string, Styles & { id: string }>).values()]
      return {
        ...base,
        nodes: vertices.map((v) => ({
          id: String(v.id),
          label: String(v.text ?? v.id),
          classes: (v.classes as string[]) ?? [],
          styles: [...((v.styles as string[]) ?? []), ...((v.textStyles as string[]) ?? [])],
        })),
        subgraphs: (db.getSubGraphs() as { id: string; title: string; nodes: string[] }[]).map(
          (s) => ({ id: s.id, title: s.title, nodes: s.nodes }),
        ),
        classDefs: classes.map((c) => ({
          name: c.id,
          styles: [...(c.styles ?? []), ...(c.textStyles ?? [])],
        })),
      }
    }

    if (diagram.type === 'sequence') {
      const L = db.LINETYPE as Record<string, number>
      const messageTypes = new Set(
        [
          'SOLID',
          'DOTTED',
          'SOLID_CROSS',
          'DOTTED_CROSS',
          'SOLID_OPEN',
          'DOTTED_OPEN',
          'SOLID_POINT',
          'DOTTED_POINT',
          'BIDIRECTIONAL_SOLID',
          'BIDIRECTIONAL_DOTTED',
        ]
          .map((k) => L[k])
          .filter((n) => n !== undefined),
      )
      const all = db.getMessages() as {
        from?: string
        to?: string
        message?: unknown
        type: number
      }[]
      return {
        ...base,
        messages: all
          .filter((m) => messageTypes.has(m.type))
          .map((m) => ({ from: m.from ?? '', to: m.to ?? '', text: String(m.message ?? '') })),
        rects: all.filter((m) => m.type === L.RECT_START).map((m) => String(m.message ?? '')),
      }
    }

    if (diagram.type === 'journey') {
      const tasks = db.getTasks() as { section: string; task: string; score: number }[]
      return {
        ...base,
        tasks: tasks.map((t) => ({ section: t.section, task: t.task, score: Number(t.score) })),
      }
    }

    return base
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err)
    return { ok: false, error: message.split('\n').slice(0, 6).join('\n') }
  }
}

parentPort?.on('message', async ({ id, source }: { id: number; source: string }) => {
  parentPort?.postMessage({ id, model: await analyze(source) })
})
parentPort?.postMessage({ ready: true })
