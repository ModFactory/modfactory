/**
 * Diagram rules, shared by every door that saves or lists a capture's diagrams.
 *
 * The developer's AI writes the Mermaid; ModFactory checks it before storing a version:
 * it must parse, every element must link to capture events, it must carry no captured
 * data, and it must read in light and dark themes. Problems go back to the AI as one
 * numbered list, so it can fix them all and save again.
 */
import {
  DIAGRAM_TYPES,
  type DiagramElement,
  type DiagramType,
  type FindingData,
} from '@modfactory/shared'
import { and, asc, eq, inArray, sql } from 'drizzle-orm'
import { db, schema } from './db/index.ts'
import { type Actor, addFinding, DomainError, getCapture } from './domain.ts'
import { analyzeMermaid, type MermaidModel } from './lib/mermaid.ts'

const { captureEvents, findings } = schema

export interface DiagramInput {
  captureId: string
  diagramType: DiagramType
  title: string
  body?: string
  mermaid: string
  elements: DiagramElement[]
  model: string
}

export async function saveDiagram(input: DiagramInput, actor: Actor) {
  const capture = getCapture(input.captureId)
  if (capture.status === 'capturing')
    throw new DomainError('This capture is still recording. Try again when it stops.', 409)
  const mermaid = stripFences(input.mermaid)
  const problems = await checkDiagram(capture.id, { ...input, mermaid })
  if (problems.length) throw new DomainError(formatProblems(problems))

  // No await between reading the latest version and inserting, so versions can't collide.
  const version = latestVersion(capture.id, input.diagramType) + 1
  const data: FindingData<'diagram'> = {
    diagramType: input.diagramType,
    mermaid,
    elements: input.elements,
    version,
  }
  const id = addFinding(
    {
      captureId: capture.id,
      kind: 'diagram',
      title: input.title,
      body: input.body,
      data,
      eventRefs: [...new Set(input.elements.flatMap((e) => e.eventRefs))].sort((a, b) => a - b),
      model: input.model,
    },
    actor,
  )
  return { id, version }
}

/** Every saved version of a capture's diagrams, oldest first, without their source. */
export function listDiagramVersions(captureId: string) {
  return db
    .select({
      id: findings.id,
      diagramType: sql<DiagramType>`json_extract(${findings.data}, '$.diagramType')`,
      version: sql<number>`json_extract(${findings.data}, '$.version')`,
      title: findings.title,
      createdByModel: findings.createdByModel,
      createdAt: findings.createdAt,
    })
    .from(findings)
    .where(and(eq(findings.captureId, captureId), eq(findings.kind, 'diagram')))
    .orderBy(asc(findings.createdAt))
    .all()
}

function latestVersion(captureId: string, type: DiagramType): number {
  const row = db
    .select({ v: sql<number | null>`max(json_extract(${findings.data}, '$.version'))` })
    .from(findings)
    .where(
      and(
        eq(findings.captureId, captureId),
        eq(findings.kind, 'diagram'),
        sql`json_extract(${findings.data}, '$.diagramType') = ${type}`,
      ),
    )
    .get()
  return row?.v ?? 0
}

/** Models often wrap Mermaid in a ```mermaid fence. The stored source is the bare diagram. */
function stripFences(source: string) {
  const m = /^\s*```(?:mermaid)?\s*\n([\s\S]*?)\n\s*```\s*$/.exec(source)
  return (m?.[1] ?? source).trim()
}

function formatProblems(problems: string[]) {
  const list = problems.map((p, i) => `${i + 1}. ${p}`).join('\n')
  return `The diagram was not saved. Fix ${problems.length === 1 ? 'this' : `these ${problems.length} problems`} and call save_diagram again with the whole corrected diagram:\n${list}`
}

const quote = (s: string) => JSON.stringify(s)

function some(items: string[], max = 12) {
  return items.length <= max
    ? items.join(', ')
    : `${items.slice(0, max).join(', ')} and ${items.length - max} more`
}

/* ------------------------------ checks ------------------------------ */

export async function checkDiagram(captureId: string, input: DiagramInput): Promise<string[]> {
  const model = await analyzeMermaid(input.mermaid)
  if (!model.ok) {
    return [`Mermaid can't parse it, so it would not render anywhere:\n${model.error}`]
  }
  const keyword = DIAGRAM_TYPES[input.diagramType].keyword
  const typeMatches = {
    user_journey: model.type === 'journey',
    friction_flowchart: model.type.startsWith('flowchart'),
    api_sequence: model.type === 'sequence',
  }[input.diagramType]
  if (!typeMatches) {
    return [
      `diagramType ${input.diagramType} must be a Mermaid \`${keyword}\` diagram, but this one is "${model.type}".`,
    ]
  }
  return [
    ...themeProblems(model),
    ...elementProblems(input.diagramType, model, input.elements),
    ...eventRefProblems(captureId, input.elements),
    ...dataProblems(captureId, input),
  ]
}

/* Light and dark: the diagram must take its colors from wherever it is pasted. */

const THEME_KEYS = ['theme', 'themeVariables', 'themeCSS', 'darkMode']

function themeProblems(model: Extract<MermaidModel, { ok: true }>): string[] {
  const problems: string[] = []
  const set = model.configKeys.filter((k) => THEME_KEYS.includes(k))
  if (set.length) {
    problems.push(
      `Remove the theme settings (${set.join(', ')}) from the %%{init}%% directive or frontmatter. The diagram must use the theme of wherever it's pasted, light or dark.`,
    )
  }
  const fillWithoutColor = (styles: string[]) =>
    styles.some((s) => /^\s*fill\s*:/.test(s)) && !styles.some((s) => /^\s*color\s*:/.test(s))
  for (const c of model.classDefs ?? []) {
    if (fillWithoutColor(c.styles)) {
      problems.push(
        `classDef ${c.name} sets fill but not color. Set color too (dark text on a light fill), or its labels can't be read in dark mode. Use the palette from the diagram instructions.`,
      )
    }
  }
  for (const n of model.nodes ?? []) {
    if (fillWithoutColor(n.styles)) {
      problems.push(
        `style ${n.id} sets fill but not color. Set color too, or better, use a classDef from the palette.`,
      )
    }
  }
  for (const color of model.rects ?? []) {
    if (!isTranslucent(color)) {
      problems.push(
        `rect ${color} is opaque, so the message text on it can't be read in dark mode. Use a translucent color such as rgba(245, 158, 11, 0.15).`,
      )
    }
  }
  return problems
}

function isTranslucent(color: string) {
  if (/^\s*transparent\s*$/i.test(color)) return true
  const m = /^\s*(?:rgba|hsla)\s*\(([^)]*)\)\s*$/i.exec(color)
  const parts = m?.[1]?.split(/[\s,/]+/).filter(Boolean)
  const alpha = parts?.length === 4 ? Number.parseFloat(parts[3] ?? '') : Number.NaN
  return alpha >= 0 && alpha <= 0.35
}

/* Every element must link to the capture. */

function elementProblems(
  type: DiagramType,
  model: Extract<MermaidModel, { ok: true }>,
  elements: DiagramElement[],
): string[] {
  const problems: string[] = []
  let targets: { ref: string; describe: string }[] = []
  let what = ''

  if (type === 'friction_flowchart') {
    what = 'node id'
    const legend = new Set(
      (model.subgraphs ?? [])
        .filter((s) => /^legend$/i.test(s.id) || /^legend$/i.test(s.title.trim()))
        .flatMap((s) => [s.id, ...s.nodes]),
    )
    targets = (model.nodes ?? [])
      .filter((n) => !legend.has(n.id))
      .map((n) => ({ ref: n.id, describe: `Node ${n.id} (${quote(n.label)})` }))
  } else {
    const texts =
      type === 'user_journey'
        ? (model.tasks ?? []).map((t) => t.task.trim())
        : (model.messages ?? []).map((m) => m.text.trim())
    what = type === 'user_journey' ? 'task' : 'message'
    const seen = new Set<string>()
    for (const text of texts) {
      if (!text) problems.push(`A ${what} has no text. Give every ${what} a short label.`)
      else if (seen.has(text))
        problems.push(
          `Two ${what}s read ${quote(text)}. Make each ${what}'s text unique (add the screen, or the timing), so each one can link to its own events.`,
        )
      seen.add(text)
    }
    targets = [...seen]
      .filter(Boolean)
      .map((text) => ({ ref: text, describe: `The ${what} ${quote(text)}` }))
    if (type === 'user_journey') {
      for (const t of model.tasks ?? []) {
        if (!Number.isInteger(t.score) || t.score < 1 || t.score > 5)
          problems.push(
            `The task ${quote(t.task.trim())} has score ${t.score}. Scores are whole numbers from 1 (blocked, frustrated) to 5 (delighted).`,
          )
      }
    }
  }

  if (targets.length === 0) {
    problems.push(`The diagram has no ${what}s. Draw the capture.`)
    return problems
  }

  const refs = elements.map((e) => e.ref.trim())
  const dupes = [...new Set(refs.filter((r, i) => refs.indexOf(r) !== i))]
  for (const ref of dupes)
    problems.push(
      `elements lists ${quote(ref)} more than once. Merge its eventRefs into one entry.`,
    )

  const targetRefs = new Set(targets.map((t) => t.ref))
  const missing = targets.filter((t) => !refs.includes(t.ref))
  if (missing.length) {
    problems.push(
      `Every ${what} needs an entry in elements with the seq numbers of the events it came from. Missing: ${some(missing.map((t) => t.describe))}. Add e.g. { "ref": ${quote(missing[0]?.ref ?? '')}, "eventRefs": [12, 14] }.`,
    )
  }
  const unknown = refs.filter((r) => !targetRefs.has(r))
  if (unknown.length) {
    problems.push(
      `elements has ${some(unknown.map(quote))}, which ${unknown.length === 1 ? 'is not a' : `are not`} ${what}${unknown.length === 1 ? '' : 's'} in the diagram. Each ref must be ${type === 'friction_flowchart' ? 'a node id' : `the exact text of a ${what}`}. The diagram has: ${some([...targetRefs].map(quote), 20)}.`,
    )
  }
  return problems
}

function eventRefProblems(captureId: string, elements: DiagramElement[]): string[] {
  const cited = [...new Set(elements.flatMap((e) => e.eventRefs))]
  const found = new Set<number>()
  for (let i = 0; i < cited.length; i += 500) {
    const chunk = cited.slice(i, i + 500)
    for (const row of db
      .select({ seq: captureEvents.seq })
      .from(captureEvents)
      .where(and(eq(captureEvents.captureId, captureId), inArray(captureEvents.seq, chunk)))
      .all())
      found.add(row.seq)
  }
  const missing = cited.filter((s) => !found.has(s)).sort((a, b) => a - b)
  if (!missing.length) return []
  return [
    `eventRefs cite ${some(missing.map((s) => `#${s}`))}, which ${missing.length === 1 ? 'is not an event' : 'are not events'} in this capture. Use seq numbers from get_capture_events.`,
  ]
}

/* No real user data: field names, endpoints, status codes and timings only. */

const PATTERNS: { re: RegExp; what: string; fix: string }[] = [
  {
    re: /[\w.+-]+@[\w-]+\.[\w.-]+/,
    what: 'an email address',
    fix: 'use the field name, e.g. email',
  },
  {
    re: /\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/i,
    what: 'a record id (UUID)',
    fix: 'template it, e.g. /orders/:id',
  },
  {
    re: /[?&][\w.-]+=(?![:{<])[^\s&"'`)\]|]+/,
    what: 'a query string with real values',
    fix: 'show the endpoint only, or template the values, e.g. ?team=:teamId',
  },
  {
    re: /\/\d{2,}(?=$|[/\s?#"'`)\]|,;:])/,
    what: 'a record id in a URL path',
    fix: 'template it, e.g. /players/:id',
  },
  {
    re: /\b(?=[A-Za-z0-9_-]*\d)(?=[A-Za-z0-9_-]*[A-Za-z])[A-Za-z0-9_-]{24,}\b/,
    what: 'what looks like a token or record key',
    fix: 'leave it out',
  },
]

const MAX_SCAN_EVENTS = 10_000
const MAX_BODY_CHARS = 200_000
const MAX_VALUES = 20_000

function dataProblems(captureId: string, input: DiagramInput): string[] {
  const fields = [
    { name: 'the diagram', text: input.mermaid, lines: true },
    { name: 'title', text: input.title, lines: false },
    { name: 'body', text: input.body ?? '', lines: false },
  ]
  const where = (field: (typeof fields)[number], index: number) =>
    field.lines ? `Line ${field.text.slice(0, index).split('\n').length}` : `The ${field.name}`
  const problems: string[] = []

  for (const field of fields) {
    for (const p of PATTERNS) {
      const m = p.re.exec(field.text)
      if (m)
        problems.push(
          `${where(field, m.index)} contains ${p.what} (${quote(m[0])}). Diagrams may only show field names, endpoints, status codes and timings: ${p.fix}.`,
        )
    }
  }

  const values = capturedValues(captureId)
  const reported = new Set<string>()
  for (const field of fields) {
    const lower = field.text.toLowerCase()
    for (const [key, v] of values) {
      if (reported.has(key) || !lower.includes(key)) continue
      const m = v.re.exec(field.text)
      if (!m) continue
      reported.add(key)
      problems.push(
        `${where(field, m.index)} contains ${quote(m[0])}, a real value from this capture (${v.source}). Diagrams may only show field names, endpoints, status codes and timings: use the field name or a placeholder like <name>.`,
      )
      if (reported.size >= 10) return problems
    }
  }
  return problems
}

interface CapturedValue {
  re: RegExp
  source: string
}

/**
 * Values the participant typed or the app sent and received, which must not appear in a
 * diagram. Field names are allowed, so JSON keys and enum-like lowercase words are skipped.
 */
function capturedValues(captureId: string): Map<string, CapturedValue> {
  const rows = db
    .select({ seq: captureEvents.seq, type: captureEvents.type, payload: captureEvents.payload })
    .from(captureEvents)
    .where(
      and(
        eq(captureEvents.captureId, captureId),
        inArray(captureEvents.type, ['input', 'network', 'navigation']),
      ),
    )
    .orderBy(asc(captureEvents.seq))
    .limit(MAX_SCAN_EVENTS)
    .all()

  const keys = new Set<string>()
  const raw: { value: string; typed: boolean; source: string }[] = []
  const add = (value: unknown, typed: boolean, source: string) => {
    if (raw.length < MAX_VALUES && (typeof value === 'string' || typeof value === 'number'))
      raw.push({ value: String(value).trim(), typed, source })
  }
  const walk = (node: unknown, source: string, depth = 0) => {
    if (depth > 20 || raw.length >= MAX_VALUES) return
    if (Array.isArray(node)) for (const item of node) walk(item, source, depth + 1)
    else if (node && typeof node === 'object') {
      for (const [k, v] of Object.entries(node)) {
        keys.add(k.toLowerCase())
        walk(v, source, depth + 1)
      }
    } else add(node, false, source)
  }
  const query = (url: unknown, source: string) => {
    if (typeof url !== 'string') return
    try {
      for (const [k, v] of new URL(url, 'http://x').searchParams) {
        keys.add(k.toLowerCase())
        add(v, false, source)
      }
    } catch {}
  }
  const body = (text: unknown, source: string) => {
    if (typeof text !== 'string' || !text) return
    const s = text.slice(0, MAX_BODY_CHARS)
    try {
      walk(JSON.parse(s), source)
    } catch {
      if (/^[\w.%-]+=/.test(s)) query(`?${s}`, source)
    }
  }

  for (const { seq, type, payload } of rows) {
    const p = payload as Record<string, unknown>
    if (type === 'input' && !p.masked) {
      add(p.value, true, `typed into ${quote(String(p.label || p.selector || 'a field'))}, #${seq}`)
    } else if (type === 'navigation') {
      query(p.url, `in a page URL, #${seq}`)
    } else if (type === 'network') {
      query(p.requestUrl, `in a request URL, #${seq}`)
      body(p.requestBody, `in a request body, #${seq}`)
      body(p.responseBody, `in a response body, #${seq}`)
    }
  }

  const out = new Map<string, CapturedValue>()
  for (const { value, typed, source } of raw) {
    const key = value.toLowerCase()
    if (out.has(key) || !isSensitive(value, typed, keys)) continue
    const escaped = value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    const re = /^\d+$/.test(value)
      ? // A number, unless it's a timing or size: "1444 ms" is fine.
        new RegExp(`(?<![\\w.])${escaped}(?![\\w.]|\\s*(?:ms|s|sec|kb|mb|%))`, 'i')
      : new RegExp(`(?<![A-Za-z0-9])${escaped}(?![A-Za-z0-9])`, 'i')
    out.set(key, { re, source })
  }
  return out
}

/** Standard HTTP status wording: describes a status code, so it's allowed (e.g. "Gateway timeout"). */
const HTTP_REASONS = new Set(
  [
    'ok',
    'created',
    'accepted',
    'no content',
    'moved permanently',
    'not modified',
    'bad request',
    'unauthorized',
    'forbidden',
    'not found',
    'method not allowed',
    'not acceptable',
    'request timeout',
    'conflict',
    'gone',
    'payload too large',
    'unsupported media type',
    'unprocessable entity',
    'unprocessable content',
    'too many requests',
    'internal server error',
    'not implemented',
    'bad gateway',
    'service unavailable',
    'gateway timeout',
  ].map((r) => r.replace(/\s+/g, ' ')),
)

function isSensitive(v: string, typed: boolean, keys: Set<string>) {
  if (v.length < 4 || v.length > 200) return false
  if (/^(true|false|null|undefined|none)$/i.test(v)) return false
  if (HTTP_REASONS.has(v.toLowerCase().replace(/\s+/g, ' '))) return false
  // Endpoints and paths are allowed; ids inside them are caught by the URL patterns.
  if (/^(https?:)?\//i.test(v)) return false
  if (/^[a-z]+\/[\w.+-]+$/i.test(v)) return false // MIME types
  if (/^\d+$/.test(v)) return true // ids, account numbers (4+ digits)
  if (/^[\d.,:\s-]+$/.test(v)) return false // decimals, times: too easily confused with timings
  if (keys.has(v.toLowerCase())) return false // a field name
  if (/^[a-z][a-z0-9_-]*$/.test(v)) return false // enum-like: "active", "player_name"
  if (/\s/.test(v)) return true // names, addresses, titles
  if (/\d|@/.test(v)) return true // codes, references, emails
  return typed // a single word the participant typed, e.g. a surname in a search box
}
