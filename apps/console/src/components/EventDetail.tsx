import { ChevronDown, ChevronUp, Maximize2 } from 'lucide-react'
import { type ReactNode, useState } from 'react'
import type { Capture, Finding, TimelineEvent } from '../lib/api.ts'
import { describe, eventKind, isSlow, SLOW, statusBadge, str } from '../lib/events.ts'
import { offset } from '../lib/format.ts'
import { useCaptureNav } from '../lib/timeline.ts'
import { EventDiagrams } from './Diagrams.tsx'
import { FindingList } from './Findings.tsx'
import { Processing, SIDE_LAYOUT } from './Processing.tsx'
import { ScreenshotModal } from './ScreenshotModal.tsx'
import { Card, CardHeader, CopyButton, cx } from './ui.tsx'

/** The right-hand pane of the capture page when an event is selected. */
export function EventDetail({
  capture,
  event: e,
  events,
  findings,
  onPrev,
  onNext,
}: {
  capture: Capture
  event: TimelineEvent
  /** Every loaded event of the capture, in time order: for screenshots and narration nearby. */
  events: TimelineEvent[]
  findings: Finding[]
  onPrev?: () => void
  onNext?: () => void
}) {
  const { icon: Icon, label } = eventKind(e.type)
  const { title } = describe(e)
  const related = findings.filter((f) => f.kind !== 'diagram' && f.eventRefs.includes(e.seq))

  return (
    <div className="@container mx-auto max-w-7xl px-8 py-6">
      <div className={SIDE_LAYOUT}>
        <div className="min-w-0 space-y-8">
          <header className="flex items-start gap-3">
            <div className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-panel-2">
              <Icon
                className={cx('size-4', e.type === 'transcript' ? 'text-accent' : 'text-muted')}
              />
            </div>
            <div className="min-w-0 flex-1">
              <div className="text-xs text-muted">
                {label} · {offset(e.t)} · <span className="font-mono">#{e.seq}</span>
              </div>
              <h1
                className={cx(
                  'mt-0.5 font-semibold [overflow-wrap:anywhere]',
                  e.type === 'transcript' ? 'text-base leading-relaxed' : 'text-lg',
                )}
              >
                {title}
              </h1>
            </div>
            <div className="flex shrink-0 gap-1">
              <NavButton label="Previous event" onClick={onPrev}>
                <ChevronUp className="size-4" />
              </NavButton>
              <NavButton label="Next event" onClick={onNext}>
                <ChevronDown className="size-4" />
              </NavButton>
            </div>
          </header>

          <Body e={e} events={events} />

          {/* For an API call the diagram says most; for what the user did and said, the screen. */}
          {e.type === 'network' ? (
            <>
              <EventDiagramsSection e={e} findings={findings} />
              <Screens e={e} events={events} />
            </>
          ) : (
            <>
              <Screens e={e} events={events} />
              <EventDiagramsSection e={e} findings={findings} />
            </>
          )}
          <SaidNearby e={e} events={events} />
        </div>

        <aside aria-label="AI findings" className="min-w-0 space-y-4">
          <Processing capture={capture} />
          {(related.length > 0 || capture.status === 'processed') && (
            <Card>
              <CardHeader
                title={
                  <>
                    Findings about this event{' '}
                    <span className="font-normal text-muted">{related.length}</span>
                  </>
                }
              />
              {related.length ? (
                <FindingList findings={related} current={e.seq} />
              ) : (
                <p className="px-4 py-3 text-sm text-muted">
                  The AI linked no findings to this event.
                </p>
              )}
            </Card>
          )}
        </aside>
      </div>
    </div>
  )
}

function NavButton({
  label,
  onClick,
  children,
}: {
  label: string
  onClick?: () => void
  children: ReactNode
}) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      disabled={!onClick}
      onClick={onClick}
      className="rounded-md border border-line p-1.5 text-muted hover:bg-panel-2 hover:text-fg disabled:opacity-40 disabled:hover:bg-transparent"
    >
      {children}
    </button>
  )
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="space-y-2.5">
      <h2 className="text-xs font-semibold tracking-wide text-muted uppercase">{title}</h2>
      {children}
    </section>
  )
}

function Facts({ rows }: { rows: [string, ReactNode][] }) {
  const shown = rows.filter(([, v]) => v != null && v !== '')
  if (!shown.length) return null
  return (
    <dl className="grid grid-cols-[8rem_minmax(0,1fr)] gap-x-4 gap-y-1.5 text-sm">
      {shown.map(([k, v]) => (
        <div key={k} className="contents">
          <dt className="text-muted">{k}</dt>
          <dd className="[overflow-wrap:anywhere]">{v}</dd>
        </div>
      ))}
    </dl>
  )
}

const hidden = <span className="text-muted">Hidden (password or redacted field)</span>

const mono = (v: unknown) => (str(v) ? <span className="font-mono text-xs">{str(v)}</span> : null)

/* ------------------------------ by event type ------------------------------ */

function Body({ e, events }: { e: TimelineEvent; events: TimelineEvent[] }) {
  const p = e.payload
  switch (e.type) {
    case 'network':
      return <Network e={e} />
    case 'click':
      return (
        <Facts
          rows={[
            ['Element', str(p.text)],
            ['Selector', mono(p.selector)],
            ['Page', mono(p.url)],
          ]}
        />
      )
    case 'input':
      return (
        <Facts
          rows={[
            ['Field', str(p.label)],
            ['Value', p.masked ? hidden : mono(p.value)],
            ['Input type', str(p.inputType)],
            ['Selector', mono(p.selector)],
            ['Page', mono(p.url)],
          ]}
        />
      )
    case 'navigation':
      return (
        <Facts
          rows={[
            ['Title', str(p.title)],
            ['URL', mono(p.url)],
            ['How', str(p.kind) === 'load' ? 'Page load' : `In-page (${str(p.kind)})`],
          ]}
        />
      )
    case 'transcript':
      return <TranscriptClip e={e} events={events} />
    case 'audio':
      return p.blobId ? (
        // biome-ignore lint/a11y/useMediaCaption: the narration below is the caption
        <audio
          controls
          preload="metadata"
          src={`/api/blobs/${str(p.blobId)}`}
          className="w-full max-w-md"
          aria-label={`Voice clip at ${offset(e.t)}`}
        />
      ) : null
    case 'screenshot':
      return p.blobId ? <ScreenshotView e={e} /> : null
    default:
      return <Facts rows={[['Page', mono(p.url)]]} />
  }
}

/** A screenshot event: the image, and full screen on a click (the image or the icon). */
function ScreenshotView({ e }: { e: TimelineEvent }) {
  const [open, setOpen] = useState(false)
  const url = str(e.payload.url)
  const label = `Screenshot at ${offset(e.t)}`
  return (
    <div className="space-y-2">
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="block w-full cursor-zoom-in"
        aria-label={`${label}: view full screen`}
      >
        <img
          src={`/api/blobs/${str(e.payload.blobId)}`}
          alt={label}
          className="w-full rounded-lg border border-line hover:border-accent/60"
        />
      </button>
      <div className="flex items-center gap-3 text-xs text-muted">
        {url && <span className="min-w-0 truncate font-mono">{url}</span>}
        <button
          type="button"
          onClick={() => setOpen(true)}
          aria-label="View full screen"
          title="View full screen"
          className="ml-auto shrink-0 rounded-md p-1 hover:bg-panel-2 hover:text-fg"
        >
          <Maximize2 className="size-4" />
        </button>
      </div>
      {open && (
        <ScreenshotModal
          src={`/api/blobs/${str(e.payload.blobId)}`}
          alt={label}
          caption={[offset(e.t), url].filter(Boolean).join(' · ')}
          onClose={() => setOpen(false)}
        />
      )}
    </div>
  )
}

function Network({ e }: { e: TimelineEvent }) {
  const p = e.payload
  const status = p.status != null ? Number(p.status) : null
  return (
    <>
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <Stat label="Status">
          <span className={cx('rounded px-1.5 py-px font-medium', statusBadge(status))}>
            {status ?? 'No response'}
          </span>
        </Stat>
        <Stat label="Duration">
          <span className={cx(isSlow(e) && SLOW)}>
            {p.durationMs != null ? `${Math.round(Number(p.durationMs))} ms` : '—'}
          </span>
        </Stat>
        <Stat label="Method">{str(p.method)}</Stat>
        <Stat label="Sent by">{str(p.initiator) || '—'}</Stat>
      </div>

      <Section title="Request">
        <div className="font-mono text-xs [overflow-wrap:anywhere]">{str(p.requestUrl)}</div>
        <Headers headers={p.requestHeaders} />
        <Payload value={p.requestBody} empty="No request body." />
      </Section>

      <Section title="Response">
        <Headers headers={p.responseHeaders} />
        <Payload value={p.responseBody} empty="No response body recorded." />
        {Boolean(p.truncated) && (
          <p className="text-xs text-amber-700 dark:text-amber-400">
            ModCap shortened this body: it was too large to record in full.
          </p>
        )}
      </Section>
    </>
  )
}

function Stat({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="rounded-lg border border-line bg-panel px-3 py-2">
      <div className="text-[11px] text-muted">{label}</div>
      <div className="mt-0.5 font-mono text-sm">{children}</div>
    </div>
  )
}

function Headers({ headers }: { headers: unknown }) {
  const entries =
    headers && typeof headers === 'object' ? Object.entries(headers as Record<string, unknown>) : []
  if (!entries.length) return null
  return (
    <details className="rounded-lg border border-line bg-panel text-xs">
      <summary className="cursor-pointer px-3 py-2 text-muted hover:text-fg">
        Headers ({entries.length})
      </summary>
      <dl className="grid grid-cols-[minmax(8rem,auto)_minmax(0,1fr)] gap-x-4 gap-y-1 border-t border-line px-3 py-2 font-mono">
        {entries.map(([k, v]) => (
          <div key={k} className="contents">
            <dt className="text-muted">{k}</dt>
            <dd className="[overflow-wrap:anywhere]">{str(v)}</dd>
          </div>
        ))}
      </dl>
    </details>
  )
}

function Payload({ value, empty }: { value: unknown; empty: string }) {
  if (value == null || value === '') return <p className="text-xs text-muted">{empty}</p>
  const text = pretty(value)
  return (
    <div className="relative">
      <pre className="max-h-[50vh] overflow-auto rounded-lg border border-line bg-bg p-3 pr-24 font-mono text-[11px] leading-relaxed text-fg/90">
        {text}
      </pre>
      <CopyButton text={text} className="absolute top-2 right-2 text-xs" />
    </div>
  )
}

function pretty(v: unknown): string {
  if (typeof v !== 'string') return JSON.stringify(v, null, 2)
  try {
    return JSON.stringify(JSON.parse(v), null, 2)
  } catch {
    return v
  }
}

/** A transcript line: play it from the voice clip it came from. */
function TranscriptClip({ e, events }: { e: TimelineEvent; events: TimelineEvent[] }) {
  const clip = events.find(
    (a) =>
      a.type === 'audio' &&
      a.payload.blobId &&
      a.t <= e.t &&
      e.t <= a.t + Number(a.payload.durationMs ?? 0),
  )
  if (!clip) return null
  const from = Math.max(0, (e.t - clip.t) / 1000)
  return (
    <div className="flex items-center gap-3">
      {/* biome-ignore lint/a11y/useMediaCaption: the heading above is the caption */}
      <audio
        // A new player per line, so moving between lines of one clip starts at each line.
        key={e.seq}
        controls
        preload="metadata"
        src={`/api/blobs/${str(clip.payload.blobId)}#t=${from.toFixed(1)}`}
        onLoadedMetadata={(m) => {
          m.currentTarget.currentTime = from
        }}
        className="w-full max-w-md"
        aria-label={`Voice clip from ${offset(clip.t)}`}
      />
      <span className="text-xs text-muted">Plays from this line</span>
    </div>
  )
}

/* ------------------------------ around the event ------------------------------ */

function EventDiagramsSection({ e, findings }: { e: TimelineEvent; findings: Finding[] }) {
  const inDiagram = findings.some(
    (f) =>
      f.kind === 'diagram' &&
      (f.data.elements as { eventRefs: number[] }[] | undefined)?.some((x) =>
        x.eventRefs.includes(e.seq),
      ),
  )
  if (!inDiagram) return null
  return (
    <Section title="In the diagrams">
      <EventDiagrams seq={e.seq} type={e.type} findings={findings} />
    </Section>
  )
}

/** ModCap takes a screenshot just after each click and page change. */
const ACTIONS = new Set(['click', 'input', 'navigation', 'marker'])

function Screens({ e, events }: { e: TimelineEvent; events: TimelineEvent[] }) {
  const { showEvents } = useCaptureNav()
  const [zoomed, setZoomed] = useState<TimelineEvent | null>(null)
  if (e.type === 'screenshot') return null
  const shots = events.filter((x) => x.type === 'screenshot' && x.payload.blobId)
  const before = shots.findLast((x) => x.t < e.t)
  const after = ACTIONS.has(e.type) ? shots.find((x) => x.t >= e.t && x.t - e.t <= 5000) : undefined
  const show = [
    before && { shot: before, label: after ? 'Before' : 'Screen at the time' },
    after && { shot: after, label: 'After' },
  ].filter((x): x is { shot: TimelineEvent; label: string } => !!x)
  if (!show.length) return null
  return (
    <Section title="Screen">
      <div className="grid gap-3 sm:grid-cols-2">
        {show.map(({ shot, label }) => (
          <div key={shot.seq} className="space-y-1.5">
            <button
              type="button"
              onClick={() => setZoomed(shot)}
              className="block w-full cursor-zoom-in"
              aria-label={`${label}: view full screen`}
            >
              <img
                src={`/api/blobs/${str(shot.payload.blobId)}`}
                alt={`${label}: screenshot at ${offset(shot.t)}`}
                loading="lazy"
                className="w-full rounded-lg border border-line hover:border-accent/60"
              />
            </button>
            {/* The label goes to the screenshot in the list; the image opens it full screen. */}
            <button
              type="button"
              onClick={() => showEvents([shot.seq])}
              className="text-xs text-muted hover:text-fg"
            >
              {label} · {offset(shot.t)}
            </button>
          </div>
        ))}
      </div>
      {zoomed && (
        <ScreenshotModal
          src={`/api/blobs/${str(zoomed.payload.blobId)}`}
          alt={`Screenshot at ${offset(zoomed.t)}`}
          caption={[offset(zoomed.t), str(zoomed.payload.url)].filter(Boolean).join(' · ')}
          onClose={() => setZoomed(null)}
        />
      )}
    </Section>
  )
}

/** What the participant said around this moment: the nearest few lines within 15 seconds. */
function SaidNearby({ e, events }: { e: TimelineEvent; events: TimelineEvent[] }) {
  const { showEvents } = useCaptureNav()
  const lines =
    e.type === 'audio'
      ? events.filter(
          (x) =>
            x.type === 'transcript' && x.t >= e.t && x.t <= e.t + Number(e.payload.durationMs ?? 0),
        )
      : events
          .filter((x) => x.type === 'transcript' && x.seq !== e.seq && Math.abs(x.t - e.t) <= 15000)
          .sort((a, b) => Math.abs(a.t - e.t) - Math.abs(b.t - e.t))
          .slice(0, 3)
          .sort((a, b) => a.t - b.t)
  if (!lines.length) return null
  return (
    <Section title={e.type === 'audio' ? 'Said in this clip' : 'Said around then'}>
      <ul className="space-y-1">
        {lines.map((x) => (
          <li key={x.seq}>
            <button
              type="button"
              onClick={() => showEvents([x.seq])}
              className="flex w-full gap-3 rounded-lg px-2 py-1.5 text-left text-sm hover:bg-panel-2"
            >
              <span className="w-12 shrink-0 pt-0.5 text-right font-mono text-[11px] text-muted">
                {offset(x.t)}
              </span>
              <span>“{str(x.payload.text)}”</span>
            </button>
          </li>
        ))}
      </ul>
    </Section>
  )
}
