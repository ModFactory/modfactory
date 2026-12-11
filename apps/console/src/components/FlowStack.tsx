import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { PanelLeftClose, Plus, Tag, Workflow, X } from 'lucide-react'
import { type ReactNode, useEffect, useMemo, useState } from 'react'
import { Link, useNavigate } from 'react-router'
import { api, type FlowSummary } from '../lib/api.ts'
import { timeAgo } from '../lib/format.ts'
import { cx, ErrorText, Spinner } from './ui.tsx'

/** The project's flows, from the same query as the project pages (kept fresh by live updates). */
export function useProjectFlows(projectId: string) {
  return useQuery({
    queryKey: ['project', projectId],
    queryFn: () => api.get<{ flows: FlowSummary[] }>(`/projects/${projectId}`),
    enabled: !!projectId,
    select: (d) => d.flows,
  })
}

/**
 * The flows screens: a column of the project's flows beside the page. With nothing picked it is
 * the full list. With a flow open it folds to a narrow rail that names the flow (and capture), like
 * the collapsed app sidebar; clicking the rail opens the list again.
 */
export function FlowStack({
  projectId,
  flowId,
  flowName,
  captureLabel,
  children,
}: {
  projectId: string
  /** The open flow, if any. */
  flowId?: string
  flowName?: string
  /** The open capture, as the rail shows it: "Susan Smith 12/10". */
  captureLabel?: string
  children: ReactNode
}) {
  const [expanded, setExpanded] = useState(false)
  const open = !flowId || expanded
  return (
    <div className="flex h-full">
      {open ? (
        <FlowList
          projectId={projectId}
          selected={flowId}
          onCollapse={flowId ? () => setExpanded(false) : undefined}
          onPick={() => setExpanded(false)}
        />
      ) : (
        <FlowRail
          name={flowName ?? 'Flow'}
          captureLabel={captureLabel}
          onExpand={() => setExpanded(true)}
        />
      )}
      <div className="min-w-0 flex-1">{children}</div>
    </div>
  )
}

/** The folded column: the open flow's name (and capture) running down the side. */
function FlowRail({
  name,
  captureLabel,
  onExpand,
}: {
  name: string
  captureLabel?: string
  onExpand: () => void
}) {
  const where = captureLabel ? `${name} – ${captureLabel}` : name
  return (
    <button
      type="button"
      onClick={onExpand}
      title={`${where}. Show all flows`}
      aria-label={`Show all flows. Open: ${where}`}
      className="group flex w-11 shrink-0 cursor-e-resize flex-col items-center gap-3 border-r border-line bg-panel/50 py-4 hover:bg-panel-2"
    >
      <Workflow className="size-4 shrink-0 text-muted group-hover:text-fg" />
      {/* Centered in the rail, reading bottom to top (the letters' feet face right). */}
      <span className="flex min-h-0 w-full flex-1 items-center justify-center overflow-hidden">
        <span className="block max-h-full rotate-180 overflow-hidden text-ellipsis whitespace-nowrap text-sm [writing-mode:vertical-rl]">
          <span className="font-medium text-fg">{name}</span>
          {captureLabel && <span className="text-muted"> – {captureLabel}</span>}
        </span>
      </span>
      {/* Balances the icon, so the text sits in the rail's true middle. */}
      <span className="size-4 shrink-0" aria-hidden="true" />
    </button>
  )
}

/* Not `modfactory.`-prefixed, so a server reset keeps it. Per tab: a filter is a working state. */
const tagFilterKey = (projectId: string) => `modfactory-ui.flowTags.${projectId}`

/** The tags picked in the list's header, per project, for this tab. */
function useTagFilter(projectId: string) {
  const [picked, setPicked] = useState<string[]>(() => {
    try {
      return JSON.parse(sessionStorage.getItem(tagFilterKey(projectId)) ?? '[]')
    } catch {
      return []
    }
  })
  useEffect(() => {
    try {
      sessionStorage.setItem(tagFilterKey(projectId), JSON.stringify(picked))
    } catch {
      // Storage blocked: the filter lasts until the page reloads.
    }
  }, [projectId, picked])
  return [picked, setPicked] as const
}

/** Every tag the project's flows use, most used first, with how many flows have it. */
export function projectTags(flows: FlowSummary[]) {
  const counts = new Map<string, number>()
  for (const f of flows) for (const t of f.tags) counts.set(t, (counts.get(t) ?? 0) + 1)
  return [...counts]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .map(([tag, n]) => ({ tag, n }))
}

function FlowList({
  projectId,
  selected,
  onCollapse,
  onPick,
}: {
  projectId: string
  selected?: string
  onCollapse?: () => void
  onPick: () => void
}) {
  const q = useProjectFlows(projectId)
  const flows = q.data ?? []
  const tags = useMemo(() => projectTags(flows), [flows])
  const [picked, setPicked] = useTagFilter(projectId)
  // A tag no flow has any more can't filter anything.
  const active = picked.filter((t) => tags.some((x) => x.tag === t))
  const shown = flows.filter((f) => active.every((t) => f.tags.includes(t)))

  // Opening the list again: the open flow in view.
  useEffect(() => {
    if (selected) document.getElementById(`flow-${selected}`)?.scrollIntoView({ block: 'nearest' })
  }, [selected])

  return (
    <section
      aria-label="Flows"
      className="flex w-80 shrink-0 flex-col border-r border-line bg-panel/50"
    >
      <div className="space-y-2 border-b border-line px-3 py-2.5">
        <div className="flex items-center gap-1">
          <h2 className="flex-1 text-sm font-semibold">
            Flows <span className="font-normal text-muted">{flows.length}</span>
          </h2>
          <Link
            to={`/projects/${projectId}/flows?new=1`}
            title="New flow"
            aria-label="New flow"
            className="rounded-md p-1 text-muted hover:bg-panel-2 hover:text-fg"
          >
            <Plus className="size-4" />
          </Link>
          {onCollapse && (
            <button
              type="button"
              onClick={onCollapse}
              title="Collapse the flow list"
              aria-label="Collapse the flow list"
              className="rounded-md p-1 text-muted hover:bg-panel-2 hover:text-fg"
            >
              <PanelLeftClose className="size-4" />
            </button>
          )}
        </div>
        {tags.length > 0 && (
          // biome-ignore lint/a11y/useSemanticElements: a group of toggle buttons, not a form fieldset
          <div role="group" aria-label="Filter by tag" className="flex flex-wrap gap-1">
            <TagPill on={active.length === 0} onClick={() => setPicked([])}>
              All
            </TagPill>
            {tags.map(({ tag, n }) => (
              <TagPill
                key={tag}
                on={active.includes(tag)}
                onClick={() =>
                  setPicked(
                    active.includes(tag) ? active.filter((t) => t !== tag) : [...active, tag],
                  )
                }
              >
                {tag}
                <span className="tabular-nums opacity-60">{n}</span>
              </TagPill>
            ))}
          </div>
        )}
      </div>

      <div className="flex-1 overflow-y-auto">
        {q.isPending ? (
          <Spinner />
        ) : q.error ? (
          <div className="p-4">
            <ErrorText error={q.error} />
          </div>
        ) : flows.length === 0 ? (
          <p className="px-4 py-6 text-center text-xs text-muted">
            No flows yet.{' '}
            <Link to={`/projects/${projectId}/flows?new=1`} className="text-accent hover:underline">
              Create one
            </Link>
          </p>
        ) : shown.length === 0 ? (
          <p className="px-4 py-6 text-center text-xs text-muted">
            No flow has every tag picked.{' '}
            <button type="button" onClick={() => setPicked([])} className="text-accent">
              Show all
            </button>
          </p>
        ) : (
          <ul>
            {shown.map((f) => (
              <FlowRow key={f.id} flow={f} active={f.id === selected} onPick={onPick} />
            ))}
          </ul>
        )}
      </div>
    </section>
  )
}

function FlowRow({
  flow: f,
  active,
  onPick,
}: {
  flow: FlowSummary
  active: boolean
  onPick: () => void
}) {
  const navigate = useNavigate()
  return (
    <li className="border-b border-line/60">
      <button
        type="button"
        id={`flow-${f.id}`}
        aria-current={active ? 'page' : undefined}
        onClick={() => {
          onPick()
          navigate(`/flows/${f.id}`)
        }}
        className={cx(
          'w-full px-4 py-2.5 text-left outline-none focus-visible:ring-2 focus-visible:ring-accent/60',
          active ? 'bg-accent-soft' : 'hover:bg-panel-2',
        )}
      >
        <div className="truncate text-sm font-medium">{f.name}</div>
        {f.description && <div className="truncate text-xs text-muted">{f.description}</div>}
        <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted">
          <span>
            <span className="text-fg">{f.captureCount}</span> capture
            {f.captureCount === 1 ? '' : 's'}
            {f.unprocessedCount > 0 && ` · ${f.unprocessedCount} unprocessed`}
          </span>
          {f.openRequestCount > 0 ? (
            <span className="text-amber-700 dark:text-amber-300">
              {f.openRequestCount} request{f.openRequestCount === 1 ? '' : 's'} open
            </span>
          ) : (
            f.lastCapturedAt && <span>last {timeAgo(f.lastCapturedAt)}</span>
          )}
        </div>
        {f.tags.length > 0 && (
          <div className="mt-1.5 flex flex-wrap gap-1">
            {f.tags.map((t) => (
              <TagChip key={t}>{t}</TagChip>
            ))}
          </div>
        )}
      </button>
    </li>
  )
}

function TagPill({
  on,
  onClick,
  children,
}: {
  on: boolean
  onClick: () => void
  children: ReactNode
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

function TagChip({ children, onRemove }: { children: string; onRemove?: () => void }) {
  return (
    <span className="inline-flex items-center gap-0.5 rounded-md bg-panel-2 px-1.5 py-0.5 text-[11px] text-muted">
      {children}
      {onRemove && (
        <button
          type="button"
          onClick={onRemove}
          aria-label={`Remove tag ${children}`}
          title="Remove tag"
          className="-mr-0.5 rounded p-0.5 hover:bg-line hover:text-fg"
        >
          <X className="size-3" />
        </button>
      )}
    </span>
  )
}

/** A flow's tags, with a box to add one (suggesting the project's other tags) and × to remove. */
export function TagEditor({ flow }: { flow: { id: string; projectId: string; tags: string[] } }) {
  const qc = useQueryClient()
  const flows = useProjectFlows(flow.projectId).data ?? []
  const [draft, setDraft] = useState('')
  const save = useMutation({
    mutationFn: (tags: string[]) => api.patch(`/flows/${flow.id}`, { tags }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['flow', flow.id] })
      void qc.invalidateQueries({ queryKey: ['project', flow.projectId] })
    },
  })
  const has = (t: string) => flow.tags.some((x) => x.toLowerCase() === t.toLowerCase())
  const suggestions = projectTags(flows)
    .map((x) => x.tag)
    .filter((t) => !has(t))
  const add = () => {
    const tag = draft.replace(/\s+/g, ' ').trim()
    setDraft('')
    if (tag && !has(tag)) save.mutate([...flow.tags, tag])
  }
  const listId = `tags-${flow.id}`

  return (
    <div className="flex flex-wrap items-center gap-1.5">
      <Tag className="size-3.5 text-muted" aria-hidden="true" />
      {flow.tags.map((t) => (
        <TagChip key={t} onRemove={() => save.mutate(flow.tags.filter((x) => x !== t))}>
          {t}
        </TagChip>
      ))}
      <input
        value={draft}
        list={listId}
        maxLength={40}
        onChange={(e) => setDraft(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ',') {
            e.preventDefault()
            add()
          }
        }}
        onBlur={add}
        placeholder={flow.tags.length ? 'Add tag' : 'Add a tag, such as Billing'}
        aria-label="Add a tag"
        className="w-40 rounded-md border border-transparent bg-transparent px-1.5 py-0.5 text-xs outline-none placeholder:text-muted/70 hover:border-line focus:border-line focus:bg-bg"
      />
      <datalist id={listId}>
        {suggestions.map((t) => (
          <option key={t} value={t} />
        ))}
      </datalist>
      <ErrorText error={save.error} />
    </div>
  )
}
