import type { FindingKind } from '@modfactory/shared'
import { useInfiniteQuery, useQuery } from '@tanstack/react-query'
import {
  Bot,
  Camera,
  ChevronRight,
  Flag,
  Globe,
  Keyboard,
  type LucideIcon,
  MessageSquareQuote,
  Mic,
  MousePointerClick,
  Navigation,
  Sparkles,
} from 'lucide-react'
import { useState } from 'react'
import { Link, useParams } from 'react-router'
import { Diagrams } from '../components/Diagrams.tsx'
import {
  Card,
  CardHeader,
  cx,
  Empty,
  ErrorText,
  PageHeader,
  Pill,
  Spinner,
  StatusPill,
} from '../components/ui.tsx'
import { api, type Finding, type Flow, type FlowEvent } from '../lib/api.ts'
import { dateTime, duration, offset } from '../lib/format.ts'
import { jumpToEvents } from '../lib/timeline.ts'

const PAGE = 500

export function FlowPage() {
  const { flowId = '' } = useParams()
  const q = useQuery({
    queryKey: ['flow', flowId],
    queryFn: () => api.get<{ flow: Flow; findings: Finding[] }>(`/flows/${flowId}`),
  })

  if (q.isPending) return <Spinner />
  if (q.error) return <ErrorText error={q.error} />
  const { flow, findings } = q.data

  return (
    <>
      <div className="mb-2 text-xs text-muted">
        <Link to={`/projects/${flow.project.id}`} className="hover:text-fg">
          {flow.project.name}
        </Link>
        <ChevronRight className="mx-1 inline size-3" />
        <span className="font-mono">{flow.id}</span>
      </div>
      <PageHeader
        title={flow.title ?? 'Untitled flow'}
        sub={
          <span>
            {flow.participant.name}
            {flow.participant.role && ` · ${flow.participant.role}`} · {dateTime(flow.startedAt)} ·{' '}
            {duration(flow.startedAt, flow.endedAt)} · {flow.eventCount} events
          </span>
        }
        action={<StatusPill status={flow.status} />}
      />

      {flow.status === 'processed' && (
        <div className="mb-6 flex items-center gap-2 text-sm text-muted">
          <Sparkles className="size-4 text-accent" />
          Processed {dateTime(flow.processedAt)} by{' '}
          <span className="text-fg">{flow.processedByModel}</span>, run by{' '}
          <span className="text-fg">
            {flow.processedBy?.displayName ?? flow.processedBy?.username ?? 'unknown'}
          </span>
        </div>
      )}
      {flow.summary && <p className="mb-6 max-w-3xl text-sm leading-relaxed">{flow.summary}</p>}
      {(flow.status === 'unprocessed' || flow.status === 'processing') && (
        <ProcessCallout status={flow.status} />
      )}

      {(flow.status === 'processed' || findings.some((f) => f.kind === 'diagram')) && (
        <Diagrams flowId={flow.id} findings={findings} />
      )}

      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_400px]">
        <Timeline flowId={flow.id} />
        <Findings findings={findings.filter((f) => f.kind !== 'diagram')} />
      </div>
    </>
  )
}

function ProcessCallout({ status }: { status: 'unprocessed' | 'processing' }) {
  return (
    <Card className="mb-6 flex items-center gap-4 border-accent/30 bg-accent-soft p-4">
      <Bot className="size-6 shrink-0 text-accent" />
      <div className="text-sm">
        {status === 'processing' ? (
          <>
            A developer's AI is processing this flow right now. Findings will appear as it writes
            them.
          </>
        ) : (
          <>
            Nothing analyzed yet: ModFactory has no AI of its own. Ask yours:{' '}
            <span className="font-mono text-fg">"process the latest flow"</span>.{' '}
            <Link to="/connect-ai" className="text-accent hover:underline">
              Connect your AI
            </Link>
          </>
        )}
      </div>
    </Card>
  )
}

/* ------------------------------------------------------------------ */
/* Timeline                                                            */
/* ------------------------------------------------------------------ */

const EVENT_ICON: Record<string, LucideIcon> = {
  click: MousePointerClick,
  input: Keyboard,
  navigation: Navigation,
  network: Globe,
  transcript: MessageSquareQuote,
  audio: Mic,
  screenshot: Camera,
  marker: Flag,
}

function Timeline({ flowId }: { flowId: string }) {
  const q = useInfiniteQuery({
    queryKey: ['flow-events', flowId],
    initialPageParam: -1,
    queryFn: ({ pageParam }) =>
      api
        .get<{ events: FlowEvent[] }>(`/flows/${flowId}/events?limit=${PAGE}&after=${pageParam}`)
        .then((r) => r.events),
    getNextPageParam: (last) => (last.length === PAGE ? last.at(-1)?.seq : undefined),
  })
  // Narration is transcribed after the fact, so it arrives later than the clicks it describes:
  // show everything in the order it happened.
  const events = (q.data?.pages.flat() ?? []).sort((a, b) => a.t - b.t || a.seq - b.seq)

  return (
    <Card className="self-start">
      <CardHeader title="Timeline" />
      {q.isPending ? (
        <Spinner />
      ) : events.length === 0 ? (
        <Empty title="No events yet">Events stream in while the participant captures.</Empty>
      ) : (
        <ol className="divide-y divide-line/60">
          {events.map((e) => (
            <EventRow key={e.seq} e={e} />
          ))}
        </ol>
      )}
      {q.hasNextPage && (
        <button
          className="w-full border-t border-line py-2 text-xs text-muted hover:text-fg"
          onClick={() => q.fetchNextPage()}
        >
          {q.isFetchingNextPage ? 'Loading…' : 'Load more'}
        </button>
      )}
    </Card>
  )
}

const str = (v: unknown) => (typeof v === 'string' ? v : v == null ? '' : String(v))

function EventRow({ e }: { e: FlowEvent }) {
  const [open, setOpen] = useState(false)
  const Icon = EVENT_ICON[e.type] ?? Flag
  const p = e.payload

  let body: React.ReactNode
  switch (e.type) {
    case 'transcript':
      body = <span className="text-fg">“{str(p.text)}”</span>
      break
    case 'click':
      body = (
        <>
          Click <span className="text-fg">{str(p.text) || str(p.selector)}</span>
        </>
      )
      break
    case 'input':
      body = (
        <>
          Typed in <span className="text-fg">{str(p.label) || str(p.selector)}</span>
          {p.value != null && (
            <span className="ml-1.5 font-mono text-xs">
              {p.masked ? '••••••' : `= ${str(p.value)}`}
            </span>
          )}
        </>
      )
      break
    case 'navigation':
      body = (
        <>
          {str(p.title) || 'Page'} <span className="font-mono text-xs">{str(p.url)}</span>
        </>
      )
      break
    case 'network': {
      const status = Number(p.status)
      const ms = Number(p.durationMs)
      body = (
        <button className="flex w-full items-center gap-2 text-left" onClick={() => setOpen(!open)}>
          <span className="font-mono text-xs font-semibold text-fg">{str(p.method)}</span>
          <span className="min-w-0 flex-1 truncate font-mono text-xs">{str(p.requestUrl)}</span>
          {p.status != null && (
            <span
              className={cx(
                'font-mono text-xs',
                status >= 400 ? 'text-red-400' : 'text-emerald-400',
              )}
            >
              {status}
            </span>
          )}
          {p.durationMs != null && (
            <span className={cx('font-mono text-xs', ms > 1000 && 'text-amber-400')}>
              {Math.round(ms)}ms
            </span>
          )}
          <ChevronRight className={cx('size-3.5 transition', open && 'rotate-90')} />
        </button>
      )
      break
    }
    case 'audio':
      body = p.blobId ? (
        // biome-ignore lint/a11y/useMediaCaption: the transcript rows next to it are the captions
        <audio
          controls
          preload="none"
          src={`/api/blobs/${str(p.blobId)}`}
          className="h-8 w-full max-w-xs"
          aria-label={`Narration at ${offset(e.t)}`}
        />
      ) : (
        'Narration'
      )
      break
    case 'screenshot':
      body = p.blobId ? (
        <a href={`/api/blobs/${str(p.blobId)}`} target="_blank" rel="noreferrer">
          <img
            src={`/api/blobs/${str(p.blobId)}`}
            alt={`Screenshot at ${offset(e.t)}`}
            loading="lazy"
            className="max-h-40 rounded-md border border-line"
          />
        </a>
      ) : (
        'Screenshot'
      )
      break
    default:
      body = str(p.label) || e.type
  }

  return (
    <li
      id={`evt-${e.seq}`}
      className={cx('px-4 py-2.5', e.type === 'transcript' && 'bg-accent-soft/40')}
    >
      <div className="flex gap-3">
        <span className="w-12 shrink-0 pt-0.5 text-right font-mono text-[11px] text-muted/70">
          {offset(e.t)}
        </span>
        <Icon
          className={cx(
            'mt-0.5 size-4 shrink-0',
            e.type === 'transcript' ? 'text-accent' : 'text-muted',
          )}
        />
        <div className="min-w-0 flex-1 text-sm text-muted">{body}</div>
        <span className="shrink-0 pt-0.5 font-mono text-[10px] text-muted/50">#{e.seq}</span>
      </div>
      {open && e.type === 'network' && <NetworkDetail p={p} />}
    </li>
  )
}

function NetworkDetail({ p }: { p: Record<string, unknown> }) {
  const block = (label: string, value: unknown) =>
    value ? (
      <div>
        <div className="mb-1 text-[11px] font-medium text-muted uppercase">{label}</div>
        <pre className="max-h-64 overflow-auto rounded-md border border-line bg-bg p-2 font-mono text-[11px] text-fg/90">
          {prettyBody(value)}
        </pre>
      </div>
    ) : null
  return (
    <div className="mt-2 ml-[4.75rem] space-y-2">
      {block('Request headers', p.requestHeaders)}
      {block('Request body', p.requestBody)}
      {block('Response headers', p.responseHeaders)}
      {block('Response body', p.responseBody)}
      {Boolean(p.truncated) && (
        <div className="text-xs text-amber-400">Body truncated by ModCap.</div>
      )}
    </div>
  )
}

function prettyBody(v: unknown): string {
  if (typeof v !== 'string') return JSON.stringify(v, null, 2)
  try {
    return JSON.stringify(JSON.parse(v), null, 2)
  } catch {
    return v
  }
}

/* ------------------------------------------------------------------ */
/* Findings                                                            */
/* ------------------------------------------------------------------ */

const KINDS: { kind: FindingKind; label: string }[] = [
  { kind: 'step', label: 'Steps' },
  { kind: 'use_case', label: 'Use cases' },
  { kind: 'business_rule', label: 'Business rules' },
  { kind: 'pain_point', label: 'Pain points' },
  { kind: 'improvement', label: 'Improvements' },
  { kind: 'slow_api', label: 'Slow APIs' },
  { kind: 'artifact', label: 'Artifacts' },
]

function Findings({ findings }: { findings: Finding[] }) {
  if (findings.length === 0) {
    return (
      <Card className="self-start">
        <CardHeader title="Findings" />
        <Empty icon={<Sparkles className="size-6" />} title="No findings yet">
          When an AI processes this flow, its use cases, rules, pain points and ideas show up here.
        </Empty>
      </Card>
    )
  }
  return (
    <div className="space-y-4 self-start lg:sticky lg:top-8">
      {KINDS.map(({ kind, label }) => {
        const items = findings.filter((f) => f.kind === kind)
        if (!items.length) return null
        if (kind === 'step') items.sort((a, b) => Number(a.data.order) - Number(b.data.order))
        return (
          <Card key={kind}>
            <CardHeader
              title={
                <>
                  {label} <span className="ml-1 font-normal text-muted">{items.length}</span>
                </>
              }
            />
            <ul className="divide-y divide-line/60">
              {items.map((f) => (
                <FindingItem key={f.id} f={f} />
              ))}
            </ul>
          </Card>
        )
      })}
    </div>
  )
}

const LEVEL: Record<string, string> = {
  high: 'bg-red-500/10 text-red-300',
  medium: 'bg-amber-500/10 text-amber-300',
  low: 'bg-panel-2 text-muted',
}

function FindingItem({ f }: { f: Finding }) {
  const d = f.data
  const [open, setOpen] = useState(false)
  return (
    <li className="space-y-1.5 px-4 py-3 text-sm">
      <div className="flex items-start gap-2">
        {f.kind === 'step' && <span className="font-mono text-xs text-muted">{str(d.order)}.</span>}
        <span className="flex-1 font-medium">{f.title}</span>
        {f.kind === 'pain_point' && (
          <Pill className={LEVEL[str(d.severity)]}>{str(d.severity)}</Pill>
        )}
        {f.kind === 'business_rule' && (
          <Pill className={LEVEL[str(d.confidence)]}>{str(d.source)}</Pill>
        )}
        {f.kind === 'slow_api' && (
          <Pill className={LEVEL.medium}>{Math.round(Number(d.durationMs))}ms</Pill>
        )}
      </div>
      {f.kind === 'pain_point' && d.quote != null && (
        <blockquote className="border-l-2 border-accent/60 pl-2 text-muted italic">
          “{str(d.quote)}”
        </blockquote>
      )}
      {f.kind === 'business_rule' && <p className="text-muted">{str(d.rule)}</p>}
      {f.kind === 'step' && d.screen != null && (
        <p className="text-xs text-muted">on {str(d.screen)}</p>
      )}
      {f.kind === 'slow_api' && (
        <p className="font-mono text-xs text-muted">
          {str(d.method)} {str(d.endpoint)}
        </p>
      )}
      {f.kind === 'use_case' && (
        <div className="text-muted">
          <p>
            <span className="text-fg">{str(d.actor)}</span> wants to {str(d.goal)}
          </p>
          {Array.isArray(d.mainFlow) && (
            <ol className="mt-1 list-decimal space-y-0.5 pl-5 text-xs">
              {(d.mainFlow as unknown[]).map((s, i) => (
                // biome-ignore lint/suspicious/noArrayIndexKey: static list
                <li key={i}>{str(s)}</li>
              ))}
            </ol>
          )}
        </div>
      )}
      {f.body && <p className="whitespace-pre-wrap text-muted">{f.body}</p>}
      {f.kind === 'artifact' && (
        <>
          <button className="text-xs text-accent hover:underline" onClick={() => setOpen(!open)}>
            {open ? 'Hide' : 'Show'} {str(d.artifactType)} ({str(d.format)})
          </button>
          {open && (
            <pre className="max-h-96 overflow-auto rounded-md border border-line bg-bg p-2 font-mono text-[11px] whitespace-pre-wrap">
              {str(d.content)}
            </pre>
          )}
        </>
      )}
      <div className="flex flex-wrap items-center gap-1">
        {f.eventRefs.map((seq) => (
          <button
            key={seq}
            onClick={() => jumpToEvents([seq])}
            className="rounded bg-panel-2 px-1.5 py-0.5 font-mono text-[10px] text-muted hover:bg-accent-soft hover:text-accent"
          >
            #{seq}
          </button>
        ))}
        {f.createdByModel && (
          <span className="ml-auto text-[10px] text-muted/60">{f.createdByModel}</span>
        )}
      </div>
    </li>
  )
}
