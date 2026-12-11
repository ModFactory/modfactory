import type { FindingKind } from '@modfactory/shared'
import { Sparkles } from 'lucide-react'
import { useState } from 'react'
import type { Finding } from '../lib/api.ts'
import { str } from '../lib/events.ts'
import { useCaptureNav } from '../lib/timeline.ts'
import { Card, CardHeader, cx, Empty, Pill } from './ui.tsx'

export const FINDING_KINDS: { kind: FindingKind; label: string }[] = [
  { kind: 'step', label: 'Steps' },
  { kind: 'use_case', label: 'Use cases' },
  { kind: 'business_rule', label: 'Business rules' },
  { kind: 'pain_point', label: 'Pain points' },
  { kind: 'improvement', label: 'Improvements' },
  { kind: 'slow_api', label: 'Slow APIs' },
  { kind: 'artifact', label: 'Artifacts' },
]

/** A capture's findings (not its diagrams), one card per kind. */
export function Findings({ findings }: { findings: Finding[] }) {
  if (findings.length === 0) {
    return (
      <Card>
        <CardHeader title="Findings" />
        <Empty icon={<Sparkles className="size-6" />} title="No findings yet">
          When an AI processes this capture, its use cases, rules, pain points and ideas show up
          here.
        </Empty>
      </Card>
    )
  }
  return (
    <div className="space-y-4">
      {FINDING_KINDS.map(({ kind, label }) => {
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
            <FindingList findings={items} />
          </Card>
        )
      })}
    </div>
  )
}

export function FindingList({ findings, current }: { findings: Finding[]; current?: number }) {
  return (
    <ul className="divide-y divide-line/60">
      {findings.map((f) => (
        <FindingItem key={f.id} f={f} current={current} />
      ))}
    </ul>
  )
}

const LEVEL: Record<string, string> = {
  high: 'bg-red-500/10 text-red-700 dark:text-red-300',
  medium: 'bg-amber-500/10 text-amber-700 dark:text-amber-300',
  low: 'bg-panel-2 text-muted',
}

/** Singular names, for labelling a finding shown outside its kind's card. */
export const FINDING_KIND_LABEL: Record<FindingKind, string> = {
  step: 'Step',
  use_case: 'Use case',
  business_rule: 'Business rule',
  pain_point: 'Pain point',
  improvement: 'Improvement',
  slow_api: 'Slow API',
  artifact: 'Artifact',
  diagram: 'Diagram',
}

/** `current`: the event being shown, so its chip isn't a link to itself. */
function FindingItem({ f, current }: { f: Finding; current?: number }) {
  const d = f.data
  const [open, setOpen] = useState(false)
  return (
    <li className="space-y-1.5 px-4 py-3 text-sm">
      {current != null && (
        <div className="text-[11px] font-medium text-muted uppercase">
          {FINDING_KIND_LABEL[f.kind]}
        </div>
      )}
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
        <EventChips seqs={f.eventRefs} current={current} />
        {f.createdByModel && (
          <span className="ml-auto text-[10px] text-muted/60">{f.createdByModel}</span>
        )}
      </div>
    </li>
  )
}

/** `#12 #13`: each selects that event on the capture page. */
export function EventChips({ seqs, current }: { seqs: number[]; current?: number | null }) {
  const { showEvents } = useCaptureNav()
  return (
    <span className="flex flex-wrap gap-1">
      {seqs.map((seq) => (
        <button
          key={seq}
          onClick={() => showEvents([seq])}
          disabled={seq === current}
          className={cx(
            'rounded px-1.5 py-0.5 font-mono text-[10px]',
            seq === current
              ? 'bg-accent-soft text-accent'
              : 'bg-panel-2 text-muted hover:bg-accent-soft hover:text-accent',
          )}
        >
          #{seq}
        </button>
      ))}
    </span>
  )
}
