import type { CaptureStatus, RequestStatus } from '@modfactory/shared'
import { Check, Copy, Loader2 } from 'lucide-react'
import {
  type ButtonHTMLAttributes,
  type InputHTMLAttributes,
  type ReactNode,
  useState,
} from 'react'

const cx = (...c: (string | false | null | undefined)[]) => c.filter(Boolean).join(' ')

type Variant = 'primary' | 'ghost' | 'danger' | 'outline'

export function Button({
  variant = 'primary',
  className,
  loading,
  children,
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant; loading?: boolean }) {
  return (
    <button
      type="button"
      {...props}
      disabled={props.disabled || loading}
      className={cx(
        'inline-flex items-center justify-center gap-1.5 rounded-lg px-3 py-1.5 text-sm font-medium transition disabled:cursor-not-allowed disabled:opacity-50',
        variant === 'primary' && 'bg-accent text-white hover:brightness-110',
        variant === 'outline' && 'border border-line bg-panel-2 hover:border-muted/50',
        variant === 'ghost' && 'text-muted hover:bg-panel-2 hover:text-fg',
        variant === 'danger' && 'text-red-700 dark:text-red-400 hover:bg-red-500/10',
        className,
      )}
    >
      {loading && <Loader2 className="size-3.5 animate-spin" />}
      {children}
    </button>
  )
}

export function Input({ className, ...props }: InputHTMLAttributes<HTMLInputElement>) {
  return (
    <input
      {...props}
      className={cx(
        'w-full rounded-lg border border-line bg-bg px-3 py-2 text-sm outline-none placeholder:text-muted/60 focus:border-accent',
        className,
      )}
    />
  )
}

export function Field({
  label,
  children,
  hint,
}: {
  label: string
  children: ReactNode
  hint?: string
}) {
  return (
    // biome-ignore lint/a11y/noLabelWithoutControl: the control is passed as children
    <label className="block space-y-1.5">
      <span className="text-xs font-medium text-muted">{label}</span>
      {children}
      {hint && <span className="block text-xs text-muted/70">{hint}</span>}
    </label>
  )
}

export function Card({ className, children }: { className?: string; children: ReactNode }) {
  return <div className={cx('rounded-xl border border-line bg-panel', className)}>{children}</div>
}

export function CardHeader({ title, action }: { title: ReactNode; action?: ReactNode }) {
  return (
    <div className="flex items-center justify-between border-b border-line px-4 py-3">
      <h2 className="text-sm font-semibold">{title}</h2>
      {action}
    </div>
  )
}

export function PageHeader({
  title,
  sub,
  action,
}: {
  title: ReactNode
  sub?: ReactNode
  action?: ReactNode
}) {
  return (
    <div className="mb-6 flex items-end justify-between gap-4">
      <div className="min-w-0">
        <h1 className="truncate text-xl font-semibold tracking-tight">{title}</h1>
        {sub && <div className="mt-1 text-sm text-muted">{sub}</div>}
      </div>
      {action}
    </div>
  )
}

const STATUS: Record<CaptureStatus, { label: string; cls: string; dot: string }> = {
  capturing: {
    label: 'Capturing',
    cls: 'text-rose-700 dark:text-rose-300 bg-rose-500/10',
    dot: 'bg-rose-400 animate-pulse',
  },
  unprocessed: {
    label: 'Unprocessed',
    cls: 'text-amber-700 dark:text-amber-300 bg-amber-500/10',
    dot: 'bg-amber-400',
  },
  processing: {
    label: 'Processing',
    cls: 'text-sky-700 dark:text-sky-300 bg-sky-500/10',
    dot: 'bg-sky-400 animate-pulse',
  },
  processed: {
    label: 'Processed',
    cls: 'text-emerald-700 dark:text-emerald-300 bg-emerald-500/10',
    dot: 'bg-emerald-400',
  },
}

export function StatusPill({ status }: { status: CaptureStatus }) {
  const s = STATUS[status]
  return (
    <Pill className={s.cls} dot={s.dot}>
      {s.label}
    </Pill>
  )
}

const REQUEST_STATUS: Record<RequestStatus, { label: string; cls: string; dot: string }> = {
  pending: {
    label: 'Waiting',
    cls: 'text-amber-700 dark:text-amber-300 bg-amber-500/10',
    dot: 'bg-amber-400',
  },
  in_progress: {
    label: 'Recording',
    cls: 'text-rose-700 dark:text-rose-300 bg-rose-500/10',
    dot: 'bg-rose-400 animate-pulse',
  },
  captured: {
    label: 'Captured',
    cls: 'text-emerald-700 dark:text-emerald-300 bg-emerald-500/10',
    dot: 'bg-emerald-400',
  },
  declined: { label: 'Declined', cls: 'bg-panel-2 text-muted', dot: 'bg-muted' },
  cancelled: { label: 'Cancelled', cls: 'bg-panel-2 text-muted', dot: 'bg-muted' },
}

/** Where a capture request stands, as the admin sees it. */
export function RequestStatusPill({ status }: { status: RequestStatus }) {
  const s = REQUEST_STATUS[status]
  return (
    <Pill className={s.cls} dot={s.dot}>
      {s.label}
    </Pill>
  )
}

export function Pill({
  className,
  dot,
  children,
}: {
  className?: string
  dot?: string
  children: ReactNode
}) {
  return (
    <span
      className={cx(
        'inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-xs font-medium',
        className,
      )}
    >
      {dot && <span className={cx('size-1.5 rounded-full', dot)} />}
      {children}
    </span>
  )
}

export function CopyButton({
  text,
  label = 'Copy',
  className,
  variant = 'outline',
}: {
  text: string
  label?: string
  className?: string
  variant?: Variant
}) {
  const [done, setDone] = useState(false)
  return (
    <Button
      variant={variant}
      className={className}
      onClick={async () => {
        await navigator.clipboard.writeText(text)
        setDone(true)
        setTimeout(() => setDone(false), 1500)
      }}
    >
      {done ? (
        <Check
          className={cx(
            'size-3.5',
            variant !== 'primary' && 'text-emerald-700 dark:text-emerald-400',
          )}
        />
      ) : (
        <Copy className="size-3.5" />
      )}
      {done ? 'Copied' : label}
    </Button>
  )
}

export function CodeBlock({ code, wrap = false }: { code: string; wrap?: boolean }) {
  return (
    <div className="relative">
      <pre
        className={cx(
          'rounded-lg border border-line bg-bg p-4 pr-24 font-mono text-xs leading-relaxed text-fg/90',
          wrap ? 'whitespace-pre-wrap [overflow-wrap:anywhere]' : 'overflow-x-auto',
        )}
      >
        {code}
      </pre>
      <CopyButton text={code} className="absolute top-2 right-2" />
    </div>
  )
}

export function Empty({
  icon,
  title,
  children,
}: {
  icon?: ReactNode
  title: string
  children?: ReactNode
}) {
  return (
    <div className="flex flex-col items-center justify-center gap-2 px-6 py-12 text-center">
      {icon && <div className="text-muted">{icon}</div>}
      <div className="text-sm font-medium">{title}</div>
      {children && <div className="max-w-sm text-sm text-muted">{children}</div>}
    </div>
  )
}

export function Spinner() {
  return (
    <div className="flex h-full min-h-40 items-center justify-center text-muted">
      <Loader2 className="size-5 animate-spin" />
    </div>
  )
}

export function ErrorText({ error }: { error: unknown }) {
  if (!error) return null
  return (
    <p className="text-sm text-red-700 dark:text-red-400">
      {error instanceof Error ? error.message : String(error)}
    </p>
  )
}

export { cx }
