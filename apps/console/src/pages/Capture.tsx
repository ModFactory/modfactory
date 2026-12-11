import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { ChevronLeft, Pencil } from 'lucide-react'
import {
  type KeyboardEvent,
  type PointerEvent,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import { Link, useParams, useSearchParams } from 'react-router'
import { Diagrams } from '../components/Diagrams.tsx'
import { EventDetail } from '../components/EventDetail.tsx'
import { Findings } from '../components/Findings.tsx'
import { FlowStack } from '../components/FlowStack.tsx'
import { Processing, SIDE_LAYOUT } from '../components/Processing.tsx'
import { Button, cx, ErrorText, Input, PageHeader, Spinner, StatusPill } from '../components/ui.tsx'
import {
  api,
  type Capture,
  type Finding,
  type FlowSummary,
  type TimelineEvent,
} from '../lib/api.ts'
import { useRememberProject } from '../lib/currentProject.ts'
import {
  describe,
  EVENT_GROUPS,
  type EventGroup,
  eventKind,
  groupOf,
  isSlow,
  SLOW,
  statusBadge,
  str,
} from '../lib/events.ts'
import { dateTime, duration, offset } from '../lib/format.ts'
import { CaptureNavContext, flashEvents } from '../lib/timeline.ts'

/** "12/10": a capture's day, as the flow rail shows it. */
const shortDate = (iso: string) =>
  new Date(iso).toLocaleDateString(undefined, { month: 'numeric', day: 'numeric' })

const PAGE = 500

/**
 * A capture, laid out like a mail app: its events in a list on the left (the capture itself first),
 * and whatever is selected on the right. The selected event is in the URL (?event=12).
 */
export function CapturePage() {
  const { captureId = '' } = useParams()
  const [params, setParams] = useSearchParams()
  const selected = params.get('event') ? Number(params.get('event')) : null
  // The filter pills: groups turned off. None off is "All".
  const [off, setOff] = useState<ReadonlySet<EventGroup>>(new Set())
  const detail = useRef<HTMLDivElement>(null)

  const captureQ = useQuery({
    queryKey: ['capture', captureId],
    queryFn: () => api.get<{ capture: Capture; findings: Finding[] }>(`/captures/${captureId}`),
  })
  useRememberProject(captureQ.data?.capture.projectId)
  const eventsQ = useInfiniteQuery({
    queryKey: ['capture-events', captureId],
    initialPageParam: -1,
    queryFn: ({ pageParam }) =>
      api
        .get<{ events: TimelineEvent[] }>(
          `/captures/${captureId}/events?limit=${PAGE}&after=${pageParam}`,
        )
        .then((r) => r.events),
    getNextPageParam: (last) => (last.length === PAGE ? last.at(-1)?.seq : undefined),
  })
  // Narration is transcribed after the fact, so it arrives later than the clicks it describes:
  // show everything in the order it happened.
  const events = useMemo(
    () => (eventsQ.data?.pages.flat() ?? []).sort((a, b) => a.t - b.t || a.seq - b.seq),
    [eventsQ.data],
  )
  const visible = useMemo(
    () =>
      events.filter((e) => {
        if (!off.size) return true
        const group = groupOf(e.type)
        return !!group && !off.has(group)
      }),
    [events, off],
  )
  const counts = useMemo(() => {
    const c: Partial<Record<EventGroup, number>> = {}
    for (const e of events) {
      const group = groupOf(e.type)
      if (group) c[group] = (c[group] ?? 0) + 1
    }
    return c
  }, [events])

  const select = useCallback(
    (seq: number | null) => setParams(seq == null ? {} : { event: String(seq) }, { replace: true }),
    [setParams],
  )
  const nav = useMemo(
    () => ({
      selected,
      showEvents: (seqs: number[]) => {
        const [first] = seqs
        if (first == null) return
        // Show everything if the filter would hide what was asked for.
        const hidden = seqs.some((s) => !visible.some((e) => e.seq === s))
        if (hidden) setOff(new Set())
        select(first)
        requestAnimationFrame(() => flashEvents(seqs))
      },
    }),
    [selected, select, visible],
  )

  // An event further on than what's loaded (a link, or a finding's chip): load until it's there.
  const missing = selected != null && !events.some((e) => e.seq === selected)
  useEffect(() => {
    if (missing && eventsQ.hasNextPage && !eventsQ.isFetchingNextPage) void eventsQ.fetchNextPage()
  }, [missing, eventsQ])

  // Each selection starts at the top of the detail pane, with its row in view in the list.
  // If the keyboard is in the list, focus follows the selection too.
  useEffect(() => {
    detail.current?.scrollTo({ top: 0 })
    const rowEl = document.getElementById(selected == null ? 'capture-row' : `evt-${selected}`)
    rowEl?.scrollIntoView({ block: 'nearest' })
    if (rowEl && document.activeElement?.closest('aside') && document.activeElement !== rowEl)
      rowEl.focus({ preventScroll: true })
  }, [selected])

  if (captureQ.isPending) return <Spinner />
  if (captureQ.error)
    return (
      <div className="p-8">
        <ErrorText error={captureQ.error} />
      </div>
    )
  const { capture, findings } = captureQ.data

  const at = selected == null ? -1 : visible.findIndex((e) => e.seq === selected)
  const event = selected == null ? null : events.find((e) => e.seq === selected)
  const move = (to: number) => select(to < 0 ? null : (visible[to]?.seq ?? selected))

  return (
    <CaptureNavContext.Provider value={nav}>
      <FlowStack
        projectId={capture.project.id}
        flowId={capture.flow.id}
        flowName={capture.flow.name}
        captureLabel={[capture.name, `${capture.participant.name} ${shortDate(capture.startedAt)}`]
          .filter(Boolean)
          .join(' – ')}
      >
        <div className="flex h-full">
          <EventList
            capture={capture}
            findings={findings}
            events={visible}
            total={events.length}
            off={off}
            counts={counts}
            onFilter={setOff}
            selected={selected}
            onSelect={select}
            hasMore={!!eventsQ.hasNextPage}
            loadingMore={eventsQ.isFetchingNextPage}
            onLoadMore={() => eventsQ.fetchNextPage()}
            loading={eventsQ.isPending}
          />
          <div ref={detail} className="min-w-0 flex-1 overflow-y-auto">
            {selected == null ? (
              <Overview capture={capture} findings={findings} />
            ) : event ? (
              <EventDetail
                capture={capture}
                event={event}
                events={events}
                findings={findings}
                onPrev={at >= 0 ? () => move(at - 1) : undefined}
                onNext={at >= 0 && at < visible.length - 1 ? () => move(at + 1) : undefined}
              />
            ) : eventsQ.isPending || eventsQ.hasNextPage ? (
              <Spinner />
            ) : (
              <p className="p-8 text-sm text-muted">This capture has no event #{selected}.</p>
            )}
          </div>
        </div>
      </FlowStack>
    </CaptureNavContext.Provider>
  )
}

/* ------------------------------------------------------------------ */
/* The list                                                            */
/* ------------------------------------------------------------------ */

function EventList({
  capture,
  findings,
  events,
  total,
  off,
  counts,
  onFilter,
  selected,
  onSelect,
  hasMore,
  loadingMore,
  onLoadMore,
  loading,
}: {
  capture: Capture
  findings: Finding[]
  events: TimelineEvent[]
  total: number
  off: ReadonlySet<EventGroup>
  counts: Partial<Record<EventGroup, number>>
  onFilter: (off: ReadonlySet<EventGroup>) => void
  selected: number | null
  onSelect: (seq: number | null) => void
  hasMore: boolean
  loadingMore: boolean
  onLoadMore: () => void
  loading: boolean
}) {
  // Which events the AI's findings point at, to mark them in the list.
  const bySeq = useMemo(() => {
    const m = new Map<number, Finding[]>()
    for (const f of findings) {
      if (f.kind === 'diagram') continue
      for (const seq of f.eventRefs) m.set(seq, [...(m.get(seq) ?? []), f])
    }
    return m
  }, [findings])

  // ↑/↓ move through the list, like a mail app. The capture itself is the first row.
  const onKeyDown = (k: KeyboardEvent<HTMLDivElement>) => {
    if (k.key !== 'ArrowDown' && k.key !== 'ArrowUp') return
    k.preventDefault()
    const at = selected == null ? -1 : events.findIndex((e) => e.seq === selected)
    const to = Math.min(Math.max(at + (k.key === 'ArrowDown' ? 1 : -1), -1), events.length - 1)
    const seq = to < 0 ? null : (events[to]?.seq ?? null)
    onSelect(seq)
    document.getElementById(seq == null ? 'capture-row' : `evt-${seq}`)?.focus()
  }

  const [width, resize] = useListWidth()

  return (
    <aside
      style={{ width }}
      className="relative flex shrink-0 flex-col border-r border-line bg-panel/50"
    >
      <ResizeHandle width={width} onResize={resize} />
      <div className="space-y-2 border-b border-line px-3 py-2.5">
        <Link
          to={`/flows/${capture.flow.id}`}
          title={`${capture.project.name} › ${capture.flow.name}`}
          className="flex min-w-0 items-center gap-0.5 text-xs text-muted hover:text-fg"
        >
          <ChevronLeft className="size-3.5 shrink-0" />
          <span className="truncate">{capture.flow.name}</span>
        </Link>
        <FilterPills off={off} counts={counts} onChange={onFilter} />
      </div>

      {/* biome-ignore lint/a11y/noStaticElementInteractions: arrow keys move between the row buttons inside */}
      <div className="flex-1 overflow-y-auto" onKeyDown={onKeyDown}>
        <CaptureRow
          capture={capture}
          findings={findings.filter((f) => f.kind !== 'diagram').length}
          active={selected == null}
          onClick={() => onSelect(null)}
        />
        {loading ? (
          <Spinner />
        ) : total === 0 ? (
          <p className="px-4 py-6 text-center text-xs text-muted">
            No events yet. They stream in while the participant records.
          </p>
        ) : events.length === 0 ? (
          <p className="px-4 py-6 text-center text-xs text-muted">
            {off.size === Object.keys(EVENT_GROUPS).length
              ? 'Every kind is turned off. Click a pill above to show it.'
              : 'Nothing of these kinds.'}
          </p>
        ) : (
          <ol>
            {events.map((e) => (
              <EventRow
                key={e.seq}
                e={e}
                findings={bySeq.get(e.seq)}
                active={e.seq === selected}
                onClick={() => onSelect(e.seq)}
              />
            ))}
          </ol>
        )}
        {hasMore && (
          <button
            type="button"
            className="w-full border-t border-line py-2 text-xs text-muted hover:text-fg"
            onClick={onLoadMore}
          >
            {loadingMore ? 'Loading…' : 'Load more'}
          </button>
        )}
      </div>
    </aside>
  )
}

/** Pills that turn kinds of events on and off; "All" turns every kind back on. */
function FilterPills({
  off,
  counts,
  onChange,
}: {
  off: ReadonlySet<EventGroup>
  counts: Partial<Record<EventGroup, number>>
  onChange: (off: ReadonlySet<EventGroup>) => void
}) {
  const toggle = (g: EventGroup) => {
    const next = new Set(off)
    if (next.has(g)) next.delete(g)
    else next.add(g)
    onChange(next)
  }
  return (
    // biome-ignore lint/a11y/useSemanticElements: a group of toggle buttons, not a form fieldset
    <div role="group" aria-label="Show in the timeline" className="flex flex-wrap gap-1">
      <Pill on={off.size === 0} onClick={() => onChange(new Set())}>
        All
      </Pill>
      {(Object.keys(EVENT_GROUPS) as EventGroup[]).map((g) => (
        <Pill key={g} on={!off.has(g)} onClick={() => toggle(g)}>
          {EVENT_GROUPS[g].label}
          <span className="tabular-nums opacity-60">{counts[g] ?? 0}</span>
        </Pill>
      ))}
    </div>
  )
}

function Pill({
  on,
  onClick,
  children,
}: {
  on: boolean
  onClick: () => void
  children: React.ReactNode
}) {
  return (
    <button
      type="button"
      aria-pressed={on}
      onClick={onClick}
      className={cx(
        'inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-xs transition-colors',
        on
          ? 'border-accent/30 bg-accent-soft text-accent'
          : 'border-line text-muted hover:border-fg/20 hover:text-fg',
      )}
    >
      {children}
    </button>
  )
}

const row = 'w-full text-left outline-none focus-visible:ring-2 focus-visible:ring-accent/60'

/* Not `modfactory.`-prefixed, so a server reset (Settings) keeps it. */
const WIDTH_KEY = 'modfactory-ui.eventListWidth'
const WIDTH = { min: 240, max: 640, initial: 320 }
const clampWidth = (w: number) => Math.round(Math.min(Math.max(w, WIDTH.min), WIDTH.max))

/** The event list's width, remembered between visits. `resize(w, save)` saves only when asked. */
function useListWidth() {
  const [width, setWidth] = useState(() =>
    clampWidth(Number(localStorage.getItem(WIDTH_KEY)) || WIDTH.initial),
  )
  const resize = useCallback((w: number, save: boolean) => {
    const next = clampWidth(w)
    setWidth(next)
    if (save) localStorage.setItem(WIDTH_KEY, String(next))
  }, [])
  return [width, resize] as const
}

/**
 * The list's right edge: drag it, or focus it and use ←/→. Double-click puts it back.
 * Saved when the drag ends, not on every move.
 */
function ResizeHandle({
  width,
  onResize,
}: {
  width: number
  onResize: (w: number, save: boolean) => void
}) {
  const drag = useRef<{ x: number; width: number; last: number } | null>(null)
  const onPointerDown = (e: PointerEvent<HTMLDivElement>) => {
    e.preventDefault()
    e.currentTarget.setPointerCapture(e.pointerId)
    drag.current = { x: e.clientX, width, last: width }
    document.body.style.cursor = 'col-resize'
    document.body.style.userSelect = 'none'
  }
  const onPointerMove = (e: PointerEvent<HTMLDivElement>) => {
    if (!drag.current) return
    drag.current.last = drag.current.width + e.clientX - drag.current.x
    onResize(drag.current.last, false)
  }
  const end = () => {
    if (!drag.current) return
    onResize(drag.current.last, true)
    drag.current = null
    document.body.style.cursor = ''
    document.body.style.userSelect = ''
  }
  return (
    // biome-ignore lint/a11y/useSemanticElements: an <hr> can't be dragged or focused
    <div
      role="separator"
      aria-orientation="vertical"
      aria-label="Resize the event list"
      aria-valuenow={width}
      aria-valuemin={WIDTH.min}
      aria-valuemax={WIDTH.max}
      tabIndex={0}
      title="Drag to resize. Double-click to reset."
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={end}
      onPointerCancel={end}
      onDoubleClick={() => onResize(WIDTH.initial, true)}
      onKeyDown={(e) => {
        if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return
        e.preventDefault()
        onResize(width + (e.key === 'ArrowRight' ? 16 : -16), true)
      }}
      className="group absolute inset-y-0 -right-1 z-10 w-2 cursor-col-resize outline-none"
    >
      <div className="mx-auto h-full w-0.5 transition-colors group-hover:bg-accent/60 group-focus-visible:bg-accent" />
    </div>
  )
}

function CaptureRow({
  capture,
  findings,
  active,
  onClick,
}: {
  capture: Capture
  findings: number
  active: boolean
  onClick: () => void
}) {
  return (
    <button
      id="capture-row"
      type="button"
      aria-current={active || undefined}
      onClick={onClick}
      className={cx(
        row,
        'block border-b border-line px-3 py-3',
        active ? 'bg-accent-soft' : 'hover:bg-panel-2',
      )}
    >
      <div className="flex items-start gap-2">
        <span className="min-w-0 flex-1 text-sm leading-snug font-semibold">
          {captureHeading(capture)}
        </span>
        <StatusPill status={capture.status} />
      </div>
      <div className="mt-1 truncate text-xs text-muted">
        {capture.participant.name} · {dateTime(capture.startedAt)}
      </div>
      <div className="mt-0.5 text-xs text-muted">
        {duration(capture.startedAt, capture.endedAt)} · {capture.eventCount} events
        {findings > 0 && ` · ${findings} findings`}
      </div>
    </button>
  )
}

function EventRow({
  e,
  findings,
  active,
  onClick,
}: {
  e: TimelineEvent
  findings?: Finding[]
  active: boolean
  onClick: () => void
}) {
  const { icon: Icon } = eventKind(e.type)
  const { title, sub } = describe(e)
  const speech = e.type === 'transcript'
  const pain = findings?.some((f) => f.kind === 'pain_point')
  return (
    <li>
      <button
        id={`evt-${e.seq}`}
        type="button"
        aria-current={active || undefined}
        onClick={onClick}
        className={cx(
          row,
          'flex gap-2.5 border-b border-line/50 px-3 py-2',
          active ? 'bg-accent-soft' : 'hover:bg-panel-2',
        )}
      >
        <Icon className={cx('mt-0.5 size-4 shrink-0', speech ? 'text-accent' : 'text-muted')} />
        <div className="min-w-0 flex-1">
          <div
            className={cx(
              'text-sm',
              speech ? 'line-clamp-2 text-fg/90' : 'truncate',
              e.type === 'network' && 'font-mono text-xs',
            )}
          >
            {title}
          </div>
          {e.type === 'network' ? (
            <div className="mt-1 flex items-center gap-1.5 font-mono text-[11px]">
              <span
                className={cx('rounded px-1.5 py-px font-medium', statusBadge(e.payload.status))}
              >
                {e.payload.status != null ? str(e.payload.status) : 'no response'}
              </span>
              {e.payload.durationMs != null && (
                <span className={isSlow(e) ? SLOW : 'text-muted'}>
                  {Math.round(Number(e.payload.durationMs))}ms
                </span>
              )}
            </div>
          ) : (
            sub && <div className="mt-0.5 truncate text-xs text-muted">{sub}</div>
          )}
          {e.type === 'screenshot' && e.payload.blobId != null && (
            <img
              src={`/api/blobs/${str(e.payload.blobId)}`}
              alt=""
              loading="lazy"
              className="mt-1.5 aspect-[16/10] w-full max-w-40 rounded border border-line object-cover object-top"
            />
          )}
        </div>
        {/* Like a mail list: the time, and under it how many findings are about this event. */}
        <div className="flex shrink-0 flex-col items-end gap-1 pt-0.5">
          <span className="font-mono text-[10px] text-muted">{offset(e.t)}</span>
          {findings && (
            <span
              title={`${findings.length} finding${findings.length === 1 ? '' : 's'} about this event${pain ? ', including a pain point' : ''}`}
              className={cx(
                'min-w-5 rounded-full px-1.5 text-center text-[10px] leading-4 font-medium tabular-nums',
                pain
                  ? 'bg-rose-500/15 text-rose-700 dark:text-rose-300'
                  : 'bg-accent-soft text-accent',
              )}
            >
              {findings.length}
            </span>
          )}
        </div>
      </button>
    </li>
  )
}

/* ------------------------------------------------------------------ */
/* The capture itself                                                     */
/* ------------------------------------------------------------------ */

/** What a capture is called: a person's name for it, else the AI's description, else its flow. */
const captureHeading = (c: Capture) => c.name ?? c.title ?? c.flow.name

/** A box to name the capture, in place of its heading. Empty clears the name. */
function RenameCapture({ capture, onDone }: { capture: Capture; onDone: () => void }) {
  const qc = useQueryClient()
  const [draft, setDraft] = useState(capture.name ?? '')
  const save = useMutation({
    mutationFn: (name: string | null) => api.patch(`/captures/${capture.id}`, { name }),
    onSuccess: async () => {
      await Promise.all([
        qc.invalidateQueries({ queryKey: ['capture', capture.id] }),
        qc.invalidateQueries({ queryKey: ['flow', capture.flow.id] }),
        qc.invalidateQueries({ queryKey: ['project', capture.project.id] }),
        qc.invalidateQueries({ queryKey: ['captures'] }),
      ])
      onDone()
    },
  })
  return (
    <form
      className="mb-6"
      onSubmit={(e) => {
        e.preventDefault()
        save.mutate(draft.trim() || null)
      }}
    >
      <label htmlFor="capture-name" className="text-xs font-medium text-muted">
        Capture name
      </label>
      <div className="mt-1 flex flex-wrap items-center gap-2">
        <Input
          id="capture-name"
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Escape') onDone()
          }}
          placeholder="e.g. Player has unpaid fees, or Bug: save reloads the list"
          maxLength={200}
          autoFocus
          className="w-[28rem] max-w-full"
        />
        <Button type="submit" loading={save.isPending}>
          Save
        </Button>
        {capture.name && (
          <Button
            variant="ghost"
            onClick={() => save.mutate(null)}
            disabled={save.isPending}
            title="Remove the name"
          >
            Clear name
          </Button>
        )}
        <Button variant="ghost" onClick={onDone}>
          Cancel
        </Button>
      </div>
      <p className="mt-1.5 text-xs text-muted">
        For a variation of the flow, such as an exception case or a bug demo. Without one, the
        capture goes by who recorded it and when.
      </p>
      <ErrorText error={save.error} />
    </form>
  )
}

function Overview({ capture, findings }: { capture: Capture; findings: Finding[] }) {
  const [renaming, setRenaming] = useState(false)
  const results = findings.filter((f) => f.kind !== 'diagram')
  return (
    <div className="@container mx-auto max-w-7xl px-8 py-8">
      <div className={SIDE_LAYOUT}>
        <div className="min-w-0">
          {renaming ? (
            <RenameCapture capture={capture} onDone={() => setRenaming(false)} />
          ) : (
            <PageHeader
              title={captureHeading(capture)}
              sub={
                <span>
                  {capture.participant.name}
                  {capture.participant.role && ` · ${capture.participant.role}`} ·{' '}
                  {dateTime(capture.startedAt)} · {duration(capture.startedAt, capture.endedAt)} ·{' '}
                  {capture.eventCount} events
                </span>
              }
              action={
                <div className="flex shrink-0 items-center gap-2">
                  <Button
                    variant="ghost"
                    onClick={() => setRenaming(true)}
                    title="Name this capture, such as an exception case or a bug demo"
                  >
                    <Pencil className="size-3.5" /> {capture.name ? 'Rename' : 'Name'}
                  </Button>
                  <StatusPill status={capture.status} />
                </div>
              }
            />
          )}
          <FlowField capture={capture} />
          {capture.request?.note && (
            <p className="mb-4 text-sm text-muted">
              Asked to capture: <span className="text-fg">{capture.request.note}</span>
            </p>
          )}
          {capture.summary && <p className="mb-6 text-sm leading-relaxed">{capture.summary}</p>}
          {(capture.status === 'processed' || findings.some((f) => f.kind === 'diagram')) && (
            <Diagrams captureId={capture.id} findings={findings} />
          )}
        </div>

        <aside aria-label="AI findings" className="min-w-0 space-y-4">
          <Processing capture={capture} />
          {(results.length > 0 || capture.status === 'processed') && (
            <Findings findings={results} />
          )}
        </aside>
      </div>
    </div>
  )
}

/** Which flow this is a capture of. Admins can file it under another flow of the project. */
function FlowField({ capture }: { capture: Capture }) {
  const qc = useQueryClient()
  const flows = useQuery({
    queryKey: ['project', capture.projectId],
    queryFn: () => api.get<{ flows: FlowSummary[] }>(`/projects/${capture.projectId}`),
  })
  const move = useMutation({
    mutationFn: (flowId: string) => api.post(`/captures/${capture.id}/move`, { flowId }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['capture', capture.id] })
      void qc.invalidateQueries({ queryKey: ['project', capture.projectId] })
    },
  })
  const others = flows.data?.flows ?? []
  return (
    <div className="mb-4 flex flex-wrap items-center gap-2 text-sm">
      <span className="text-muted">Capture of</span>
      <Link to={`/flows/${capture.flow.id}`} className="font-medium hover:text-accent">
        {capture.flow.name}
      </Link>
      {others.length > 1 && (
        <select
          aria-label="Move to another flow"
          value=""
          disabled={move.isPending}
          onChange={(e) => e.target.value && move.mutate(e.target.value)}
          className="rounded-md border border-line bg-panel px-1.5 py-0.5 text-xs text-muted hover:text-fg"
        >
          <option value="">Move to…</option>
          {others
            .filter((f) => f.id !== capture.flow.id)
            .map((f) => (
              <option key={f.id} value={f.id}>
                {f.name}
              </option>
            ))}
        </select>
      )}
      <ErrorText error={move.error} />
    </div>
  )
}
