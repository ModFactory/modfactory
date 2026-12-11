import { DIAGRAM_TYPES, type DiagramElement, type DiagramType } from '@modfactory/shared'
import { Download, RefreshCw, Workflow } from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import type { Finding } from '../lib/api.ts'
import { dateTime } from '../lib/format.ts'
import {
  DIAGRAM_BG,
  type DiagramTheme,
  download,
  renderMermaid,
  standaloneSvg,
  svgToPng,
} from '../lib/mermaid.ts'
import { useAppTheme } from '../lib/theme.ts'
import { useCaptureNav } from '../lib/timeline.ts'
import { EventChips } from './Findings.tsx'
import { Button, Card, CodeBlock, CopyButton, cx, Empty } from './ui.tsx'

export interface Diagram {
  id: string
  type: DiagramType
  version: number
  title: string
  body: string | null
  mermaid: string
  elements: DiagramElement[]
  model: string | null
  createdAt: string
}

export const TYPES = Object.keys(DIAGRAM_TYPES) as DiagramType[]

function toDiagram(f: Finding): Diagram {
  const d = f.data as {
    diagramType: DiagramType
    version: number
    mermaid: string
    elements: DiagramElement[]
  }
  return {
    id: f.id,
    type: d.diagramType,
    version: d.version,
    title: f.title,
    body: f.body,
    mermaid: d.mermaid,
    elements: d.elements,
    model: f.createdByModel,
    createdAt: f.createdAt,
  }
}

/** The newest version of each of the capture's diagrams. */
export function latestDiagrams(findings: Finding[]): Diagram[] {
  const all = findings.filter((f) => f.kind === 'diagram').map(toDiagram)
  return TYPES.flatMap((t) => {
    const [newest] = all.filter((d) => d.type === t).sort((a, b) => b.version - a.version)
    return newest ? [newest] : []
  })
}

/** The capture's three diagrams, each with its versions. Saved by a developer's AI over MCP. */
export function Diagrams({ captureId, findings }: { captureId: string; findings: Finding[] }) {
  const byType = useMemo(() => {
    const all = findings.filter((f) => f.kind === 'diagram').map(toDiagram)
    return Object.fromEntries(
      TYPES.map((t) => [t, all.filter((d) => d.type === t).sort((a, b) => b.version - a.version)]),
    ) as Record<DiagramType, Diagram[]>
  }, [findings])
  const [tab, setTab] = useState<DiagramType>(
    () => TYPES.find((t) => byType[t].length) ?? 'user_journey',
  )
  // Diagrams render (and download) in the app's theme.
  const theme = useAppTheme()
  const versions = byType[tab]
  const none = TYPES.every((t) => byType[t].length === 0)

  return (
    <Card className="mb-6 scroll-mt-8">
      <div
        id="diagrams"
        className="flex flex-wrap items-center gap-2 border-b border-line px-4 py-2"
      >
        <h2 className="mr-2 text-sm font-semibold">Diagrams</h2>
        <div role="tablist" className="flex gap-1">
          {TYPES.map((t) => (
            <button
              key={t}
              role="tab"
              aria-selected={tab === t}
              onClick={() => setTab(t)}
              className={cx(
                'rounded-lg px-2.5 py-1 text-sm transition',
                tab === t ? 'bg-panel-2 text-fg' : 'text-muted hover:text-fg',
              )}
            >
              {DIAGRAM_TYPES[t].label}
              {byType[t].length > 1 && (
                <span className="ml-1.5 text-xs text-muted">v{byType[t][0]?.version}</span>
              )}
            </button>
          ))}
        </div>
      </div>
      {none ? (
        <Empty icon={<Workflow className="size-6" />} title="No diagrams yet">
          <p className="mb-3">
            Your AI draws a user journey, a friction flowchart and an API sequence diagram. Ask it:
          </p>
          <CodeBlock code={`Make the diagrams for ModFactory capture ${captureId}`} wrap />
        </Empty>
      ) : versions.length === 0 ? (
        <Empty
          icon={<Workflow className="size-6" />}
          title={`No ${DIAGRAM_TYPES[tab].label.toLowerCase()} yet`}
        >
          <p className="mb-3">Ask your AI:</p>
          <CodeBlock
            code={`Make the ${DIAGRAM_TYPES[tab].label.toLowerCase()} diagram for ModFactory capture ${captureId}`}
            wrap
          />
        </Empty>
      ) : (
        <DiagramView key={tab} captureId={captureId} versions={versions} theme={theme} />
      )}
    </Card>
  )
}

function DiagramView({
  captureId,
  versions,
  theme,
}: {
  captureId: string
  versions: Diagram[]
  theme: DiagramTheme
}) {
  const [picked, setPicked] = useState<string | null>(null)
  // Follow the newest version as the AI saves new ones, unless an older one was picked.
  const d = versions.find((v) => v.id === picked) ?? (versions[0] as Diagram)
  const latest = d.id === versions[0]?.id
  const [svg, setSvg] = useState<string | null>(null)
  const [selected, setSelected] = useState<string | null>(null)
  const [labels, setLabels] = useState<Map<string, string>>(new Map())
  const [regenerate, setRegenerate] = useState(false)
  const { showEvents } = useCaptureNav()
  const label = DIAGRAM_TYPES[d.type].label
  const linked = useMemo(() => new Map(d.elements.map((e) => [e.ref.trim(), e.eventRefs])), [d])

  const filename = `${captureId}-${d.type.replace('_', '-')}-v${d.version}-${theme}`
  const exportImage = async (format: 'svg' | 'png') => {
    if (!svg) return
    const out = standaloneSvg(svg, theme)
    if (format === 'svg')
      download(new Blob([out.svg], { type: 'image/svg+xml' }), `${filename}.svg`)
    else download(await svgToPng(out.svg, out.width, out.height), `${filename}.png`)
  }
  const selectedRefs = selected ? (linked.get(selected) ?? []) : []

  return (
    <div>
      <div className="flex flex-wrap items-center gap-2 px-4 pt-3">
        <select
          value={d.id}
          onChange={(e) => {
            setPicked(e.target.value)
            setSelected(null)
          }}
          className="rounded-lg border border-line bg-bg px-2 py-1 text-xs"
          aria-label="Version"
        >
          {versions.map((v, i) => (
            <option key={v.id} value={v.id}>
              v{v.version}
              {i === 0 ? ' (latest)' : ''} · {dateTime(v.createdAt)}
            </option>
          ))}
        </select>
        {d.model && <span className="text-xs text-muted">by {d.model}</span>}
        {!latest && (
          <span className="text-xs text-amber-700 dark:text-amber-400">Older version</span>
        )}
        <div className="ml-auto flex flex-wrap gap-1.5">
          <CopyButton text={d.mermaid} label="Copy Mermaid" className="text-xs" />
          <CopyButton
            text={`\`\`\`mermaid\n${d.mermaid}\n\`\`\``}
            label="Copy Markdown"
            className="text-xs"
          />
          <Button
            variant="outline"
            className="text-xs"
            disabled={!svg}
            onClick={() => exportImage('svg')}
          >
            <Download className="size-3.5" /> SVG
          </Button>
          <Button
            variant="outline"
            className="text-xs"
            disabled={!svg}
            onClick={() => exportImage('png')}
          >
            <Download className="size-3.5" /> PNG
          </Button>
          <Button variant="ghost" className="text-xs" onClick={() => setRegenerate(!regenerate)}>
            <RefreshCw className="size-3.5" /> Regenerate
          </Button>
        </div>
      </div>

      {regenerate && (
        <div className="mx-4 mt-3 rounded-lg border border-accent/30 bg-accent-soft p-3 text-sm">
          <p className="mb-2 text-muted">
            ModFactory has no AI of its own, so ask yours. It saves a new version and keeps this
            one.
          </p>
          <CodeBlock
            code={`Regenerate the ${label.toLowerCase()} diagram for ModFactory capture ${captureId}`}
            wrap
          />
        </div>
      )}

      <div className="px-4 pt-3">
        <div className="text-sm font-medium">{d.title}</div>
        {d.body && <p className="mt-0.5 text-sm text-muted">{d.body}</p>}
      </div>

      <DiagramCanvas
        diagram={d}
        theme={theme}
        highlight={selected ? [selected] : []}
        onSelect={setSelected}
        onRendered={(out, found) => {
          setSvg(out)
          setLabels(found)
        }}
        className="m-4 max-h-[70vh]"
      />

      <div className="flex min-h-9 items-center gap-2 border-t border-line px-4 py-2 text-xs text-muted">
        {selected ? (
          <>
            <span className="max-w-md truncate text-fg">{elementName(d, selected, labels)}</span>
            <EventChips seqs={selectedRefs} />
            <Button
              variant="ghost"
              className="ml-auto text-xs"
              onClick={() => showEvents(selectedRefs)}
            >
              Show events
            </Button>
          </>
        ) : (
          <span>Click a step in the diagram to see the events it came from.</span>
        )}
      </div>

      <details className="border-t border-line text-xs">
        <summary className="cursor-pointer px-4 py-2 text-muted hover:text-fg">
          Linked events for all {d.elements.length} elements
        </summary>
        <ul className="divide-y divide-line/60">
          {d.elements.map((e) => (
            <li key={e.ref} className="flex items-center gap-2 px-4 py-1.5">
              <button
                className={cx(
                  'min-w-0 flex-1 truncate text-left hover:text-fg',
                  selected === e.ref.trim() ? 'text-accent' : 'text-muted',
                )}
                onClick={() => setSelected(e.ref.trim())}
              >
                {elementName(d, e.ref, labels)}
              </button>
              <EventChips seqs={e.eventRefs} />
            </li>
          ))}
        </ul>
      </details>
    </div>
  )
}

/**
 * A diagram rendered from its Mermaid source. Elements that link to events are clickable
 * (`onSelect` gets the element's ref) and the `highlight` ones are outlined.
 */
export function DiagramCanvas({
  diagram: d,
  theme,
  highlight,
  onSelect,
  onRendered,
  scrollToHighlight = false,
  className,
}: {
  diagram: Diagram
  theme: DiagramTheme
  highlight: string[]
  onSelect: (ref: string | null) => void
  /** The SVG, and each linked element's text (flowchart labels), once rendered. */
  onRendered?: (svg: string | null, labels: Map<string, string>) => void
  /** Scroll the diagram so the first highlighted element is in view. */
  scrollToHighlight?: boolean
  className?: string
}) {
  const [svg, setSvg] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const box = useRef<HTMLDivElement>(null)
  const frame = useRef<HTMLDivElement>(null)
  const linked = useMemo(() => new Map(d.elements.map((e) => [e.ref.trim(), e.eventRefs])), [d])
  const highlightKey = highlight.join('\n')
  const latest = useRef({ highlightKey, onRendered })
  latest.current = { highlightKey, onRendered }

  useEffect(() => {
    let live = true
    setError(null)
    renderMermaid(d.mermaid, theme).then(
      (out) => live && setSvg(out),
      (err: unknown) => {
        if (!live) return
        setSvg(null)
        setError(err instanceof Error ? err.message : String(err))
      },
    )
    return () => {
      live = false
    }
  }, [d.mermaid, theme])

  // Put the SVG in, then mark each element that links to events so it can be clicked.
  useEffect(() => {
    const el = box.current
    if (!el) return
    el.innerHTML = svg ?? ''
    const found = findElements(el, d.type, linked)
    for (const [node, ref] of found) {
      node.dataset.mfRef = ref
      node.classList.add('mf-linked')
      const title = document.createElementNS('http://www.w3.org/2000/svg', 'title')
      title.textContent = `Events ${linked
        .get(ref)
        ?.map((s) => `#${s}`)
        .join(' ')}. Click to select.`
      node.prepend(title)
    }
    markSelected(el, latest.current.highlightKey)
    latest.current.onRendered?.(
      svg,
      new Map(found.map(([node, ref]) => [ref, node.textContent?.trim() || ref])),
    )
  }, [svg, d.type, linked])

  // Also after each render (svg), so a highlight shown on first load scrolls into view.
  // biome-ignore lint/correctness/useExhaustiveDependencies: svg is the trigger, not an input
  useEffect(() => {
    if (!box.current) return
    const first = markSelected(box.current, highlightKey)
    if (scrollToHighlight && first && frame.current) centerIn(frame.current, first)
  }, [highlightKey, scrollToHighlight, svg])

  if (error)
    return (
      <div className={cx('space-y-2', className)}>
        <p className="text-sm text-red-700 dark:text-red-400">
          This diagram didn't render: {error}
        </p>
        <CodeBlock code={d.mermaid} />
      </div>
    )
  return (
    <div
      ref={frame}
      className={cx('overflow-auto rounded-lg border border-line p-4', className)}
      style={{ background: DIAGRAM_BG[theme] }}
    >
      {/* biome-ignore lint/a11y/noStaticElementInteractions: elements are also listed as buttons */}
      {/* biome-ignore lint/a11y/useKeyWithClickEvents: elements are also listed as buttons */}
      <div
        ref={box}
        className="mf-diagram flex min-h-24 justify-center [&_svg]:h-auto [&_svg]:max-w-full"
        onClick={(e) => {
          const hit = (e.target as Element).closest<SVGElement>('[data-mf-ref]')
          onSelect(hit?.dataset.mfRef ?? null)
        }}
      />
      {!svg && <div className="py-8 text-center text-xs text-muted">Rendering…</div>}
    </div>
  )
}

/** The diagrams that include this event, with the elements it's part of highlighted. */
export function EventDiagrams({
  seq,
  type,
  findings,
}: {
  seq: number
  /** The event's type: API calls open on the sequence diagram, other events on the journey. */
  type: string
  findings: Finding[]
}) {
  const theme = useAppTheme()
  const { showEvents } = useCaptureNav()
  const diagrams = useMemo(
    () => latestDiagrams(findings).filter((d) => d.elements.some((e) => e.eventRefs.includes(seq))),
    [findings, seq],
  )
  const preferred: DiagramType = type === 'network' ? 'api_sequence' : 'user_journey'
  const [tab, setTab] = useState<DiagramType | null>(null)
  const d =
    diagrams.find((x) => x.type === tab) ??
    diagrams.find((x) => x.type === preferred) ??
    diagrams[0]
  if (!d) return null
  const refs = d.elements.filter((e) => e.eventRefs.includes(seq)).map((e) => e.ref.trim())

  return (
    <div>
      {diagrams.length > 1 && (
        <div role="tablist" className="mb-2 flex gap-1">
          {diagrams.map((x) => (
            <button
              key={x.type}
              role="tab"
              aria-selected={x.type === d.type}
              onClick={() => setTab(x.type)}
              className={cx(
                'rounded-lg px-2.5 py-1 text-sm transition',
                x.type === d.type ? 'bg-panel-2 text-fg' : 'text-muted hover:text-fg',
              )}
            >
              {DIAGRAM_TYPES[x.type].label}
            </button>
          ))}
        </div>
      )}
      <DiagramCanvas
        key={d.id}
        diagram={d}
        theme={theme}
        highlight={refs}
        scrollToHighlight
        className="max-h-[60vh]"
        onSelect={(ref) => {
          const events = d.elements.find((e) => e.ref.trim() === ref)?.eventRefs
          if (events?.length) showEvents(events)
        }}
      />
      <p className="mt-2 text-xs text-muted">
        {DIAGRAM_TYPES[d.type].label} v{d.version}. Click another step to go to its events.
      </p>
    </div>
  )
}

/**
 * Outline the elements whose ref is in `refsKey` (newline-separated), and the arrow of a
 * highlighted sequence message. Returns the first highlighted element.
 */
function markSelected(root: HTMLElement, refsKey: string): SVGElement | null {
  const refs = new Set(refsKey ? refsKey.split('\n') : [])
  let first: SVGElement | null = null
  for (const node of root.querySelectorAll<SVGElement>('[data-mf-ref]')) {
    const on = refs.has(node.dataset.mfRef ?? '')
    node.classList.toggle('mf-selected', on)
    if (on) first ??= node
    // Mermaid draws a sequence message as its text followed by its arrow.
    const arrow = node.nextElementSibling
    if (arrow?.matches('.messageLine0, .messageLine1')) arrow.classList.toggle('mf-selected', on)
  }
  return first
}

/** Scroll `frame` so `node` sits in the middle of it, without moving the page. */
function centerIn(frame: HTMLElement, node: Element) {
  const f = frame.getBoundingClientRect()
  const n = node.getBoundingClientRect()
  frame.scrollTo({
    top: frame.scrollTop + n.top - f.top - (f.height - n.height) / 2,
    left: frame.scrollLeft + n.left - f.left - (f.width - n.width) / 2,
    behavior: 'smooth',
  })
}

/** Flowchart refs are node ids: show the node's label (read from the SVG) next to it. */
function elementName(d: Diagram, ref: string, labels: Map<string, string>) {
  const label = labels.get(ref.trim())
  return d.type === 'friction_flowchart' && label ? `${ref} · ${label}` : ref
}

/** Finds each linked element in Mermaid's SVG: flowchart nodes by id, tasks and messages by text. */
function findElements(root: HTMLElement, type: DiagramType, linked: Map<string, number[]>) {
  const found: [SVGElement, string][] = []
  if (type === 'friction_flowchart') {
    for (const node of root.querySelectorAll<SVGGElement>('g.node')) {
      const id = /flowchart-(.+)-\d+$/.exec(node.id)?.[1]
      if (id && linked.has(id)) found.push([node, id])
    }
    return found
  }
  const seen = new Set<string>()
  for (const text of root.querySelectorAll<SVGTextElement>('text')) {
    const ref = text.textContent?.trim() ?? ''
    if (!linked.has(ref) || seen.has(ref)) continue
    seen.add(ref)
    // A journey task is a box with its text: select the box too.
    const group = type === 'user_journey' ? text.closest('g') : null
    found.push([(group as SVGElement | null) ?? text, ref])
  }
  return found
}
