import { Bot, Sparkles, TriangleAlert } from 'lucide-react'
import type { ReactNode } from 'react'
import { Link } from 'react-router'
import type { Capture } from '../lib/api.ts'
import { clientLabel, dateTime, timeAgo } from '../lib/format.ts'
import { Card, CardHeader, CopyButton, cx } from './ui.tsx'

/**
 * The capture page's main pane: content on the left, the AI's side (who processed it, findings) in
 * a column on the right. A container query: the pane's width depends on the sidebars, not just
 * the window. Below 640px (a phone, or a narrow window with the timeline dragged wide) the column
 * stacks under the content. Put `@container` on a parent.
 */
export const SIDE_LAYOUT =
  'grid items-start gap-6 @min-[40rem]:grid-cols-[minmax(0,1fr)_17rem] @4xl:grid-cols-[minmax(0,1fr)_20rem] @6xl:grid-cols-[minmax(0,1fr)_24rem]'

/** Who processed the capture (AI, model, developer, when), or how to get it processed. */
export function Processing({ capture }: { capture: Capture }) {
  if (capture.status === 'processed') {
    const ai = clientLabel(capture.processedByClient)
    const developer = capture.processedBy?.displayName ?? capture.processedBy?.username
    return (
      <Card>
        <CardHeader
          title={
            <span className="flex items-center gap-2">
              <Sparkles className="size-4 text-accent" /> Processed
            </span>
          }
        />
        <dl className="grid grid-cols-[6rem_minmax(0,1fr)] gap-x-3 gap-y-2 px-4 py-3 text-sm">
          <dt className="text-muted">AI</dt>
          <dd>{ai ?? <span className="text-muted">Not reported</span>}</dd>
          <dt className="text-muted">Model</dt>
          <dd>{capture.processedByModel ?? <span className="text-muted">Not reported</span>}</dd>
          <dt className="text-muted">Developer</dt>
          <dd>{developer ?? <span className="text-muted">Unknown</span>}</dd>
          <dt className="text-muted">When</dt>
          <dd title={dateTime(capture.processedAt)}>
            {dateTime(capture.processedAt)}{' '}
            <span className="text-muted">({timeAgo(capture.processedAt)})</span>
          </dd>
        </dl>
      </Card>
    )
  }
  if (capture.status === 'processing')
    return (
      <Alert tone="info" icon={<Bot className="size-5" />} title="Being processed">
        A developer's AI is processing this capture right now. Its findings appear here as it writes
        them.
      </Alert>
    )
  if (capture.status === 'capturing')
    return (
      <Alert tone="info" icon={<Bot className="size-5" />} title="Still recording">
        Process it once the participant stops recording.
      </Alert>
    )
  return (
    <Alert tone="warn" icon={<TriangleAlert className="size-5" />} title="Not processed yet">
      <p className="mb-2">ModFactory has no AI of its own. Ask yours:</p>
      <p className="rounded-lg border border-line bg-panel px-3 py-2 text-fg">
        Process ModFactory capture{' '}
        <span className="font-mono text-xs whitespace-nowrap">{capture.id}</span>
      </p>
      <CopyButton text={`Process ModFactory capture ${capture.id}`} className="mt-2" />
      <p className="mt-3">
        No AI connected yet?{' '}
        <Link to="/connect-ai" className="text-accent hover:underline">
          Connect your AI
        </Link>
      </p>
    </Alert>
  )
}

function Alert({
  tone,
  icon,
  title,
  children,
}: {
  tone: 'warn' | 'info'
  icon: ReactNode
  title: string
  children: ReactNode
}) {
  return (
    <div
      role={tone === 'warn' ? 'alert' : 'status'}
      className={cx(
        'flex gap-3 rounded-xl border p-4 text-sm',
        tone === 'warn' ? 'border-amber-500/40 bg-amber-500/10' : 'border-accent/30 bg-accent-soft',
      )}
    >
      <span
        className={cx(
          'shrink-0',
          tone === 'warn' ? 'text-amber-700 dark:text-amber-400' : 'text-accent',
        )}
      >
        {icon}
      </span>
      <div className="min-w-0 flex-1">
        <div className="mb-1 font-semibold">{title}</div>
        <div className="text-muted">{children}</div>
      </div>
    </div>
  )
}
