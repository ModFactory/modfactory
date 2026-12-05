import type { ReactNode } from 'react'
import { Logo } from './Logo.tsx'
import { cx } from './ui.tsx'

export const WIZARD_STEPS = [
  'Admin',
  'Your AI',
  'Project',
  'Participant',
  'Install',
  'Verify',
  'Connect',
  'Microphone',
  'Record',
  'Process',
] as const
export type WizardStep = (typeof WIZARD_STEPS)[number]

/**
 * Full-screen, centered setup frame: logo, progress, one question at a time.
 * No navigation on purpose.
 */
export function WizardFrame({
  step,
  title,
  sub,
  children,
  footer,
}: {
  step: WizardStep
  title: ReactNode
  sub?: ReactNode
  children: ReactNode
  footer?: ReactNode
}) {
  const index = WIZARD_STEPS.indexOf(step)
  return (
    <div className="flex min-h-full flex-col bg-[radial-gradient(ellipse_at_top,rgba(124,92,255,0.12),transparent_60%)]">
      <header className="flex items-center justify-center pt-10">
        <Logo className="h-6 w-auto" />
      </header>

      <main className="flex flex-1 items-center justify-center px-6 py-10">
        <div key={step} className="w-full max-w-md animate-[wizard-in_240ms_ease-out]">
          <div className="mb-8 space-y-3">
            <div className="flex gap-1.5" aria-hidden="true">
              {WIZARD_STEPS.map((s, i) => (
                <div
                  key={s}
                  className={cx(
                    'h-1 flex-1 rounded-full transition-colors',
                    i < index ? 'bg-accent/60' : i === index ? 'bg-accent' : 'bg-line',
                  )}
                />
              ))}
            </div>
            <div className="text-xs font-medium tracking-wide text-muted uppercase">
              Step {index + 1} of {WIZARD_STEPS.length} · {step}
            </div>
          </div>

          <h1 className="text-2xl font-semibold tracking-tight text-balance">{title}</h1>
          {sub && <div className="mt-2 text-sm leading-relaxed text-muted">{sub}</div>}
          <div className="mt-7">{children}</div>
        </div>
      </main>

      <footer className="flex min-h-16 items-center justify-center pb-8 text-xs text-muted">
        {footer}
      </footer>
    </div>
  )
}

/** A numbered instruction list, for install and recording steps. */
export function Steps({ children }: { children: ReactNode[] }) {
  return (
    <ol className="space-y-3">
      {children.map((child, i) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: static list, order never changes
        <li key={i} className="flex gap-3 text-sm">
          <span className="flex size-6 shrink-0 items-center justify-center rounded-full border border-line bg-panel font-mono text-xs text-muted">
            {i + 1}
          </span>
          <div className="min-w-0 flex-1 pt-0.5 leading-relaxed">{child}</div>
        </li>
      ))}
    </ol>
  )
}

/** Live status row: a dot plus text. */
export function Status({
  tone,
  children,
}: {
  tone: 'waiting' | 'ok' | 'live' | 'busy' | 'warn'
  children: ReactNode
}) {
  return (
    <div className="flex items-center gap-2.5 rounded-lg border border-line bg-panel px-3.5 py-3 text-sm">
      <span className="relative flex size-2.5">
        {(tone === 'waiting' || tone === 'live' || tone === 'busy') && (
          <span
            className={cx(
              'absolute inline-flex size-full animate-ping rounded-full opacity-60',
              tone === 'live' ? 'bg-red-500' : tone === 'busy' ? 'bg-amber-400' : 'bg-accent',
            )}
          />
        )}
        <span
          className={cx(
            'relative inline-flex size-2.5 rounded-full',
            tone === 'ok' && 'bg-emerald-400',
            tone === 'waiting' && 'bg-accent',
            tone === 'live' && 'bg-red-500',
            tone === 'busy' && 'bg-amber-400',
            tone === 'warn' && 'bg-amber-400',
          )}
        />
      </span>
      <div className="min-w-0 flex-1">{children}</div>
    </div>
  )
}
