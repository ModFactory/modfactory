import { useQuery } from '@tanstack/react-query'
import { ArrowRight, Check, X } from 'lucide-react'
import { useSyncExternalStore } from 'react'
import { Link } from 'react-router'
import { api } from '../lib/api.ts'
import type { Onboarding } from '../pages/Welcome.tsx'
import { Card, cx } from './ui.tsx'

/** `modfactory.`-prefixed, so a server reset brings the card back. */
const DISMISSED_KEY = 'modfactory.setupCard.dismissed'

function steps(o: Onboarding) {
  const capture = o.latestCapture
  return [
    { label: 'Connect your AI', done: !!o.ai?.lastUsedAt },
    { label: 'Create a project', done: !!o.project },
    { label: 'Add a participant', done: !!o.participant },
    { label: 'Link ModCap', done: !!o.participant?.linkedAt },
    { label: 'Record a capture', done: !!capture && capture.status !== 'capturing' },
    { label: 'Process it with your AI', done: capture?.status === 'processed' },
  ]
}

const dismissListeners = new Set<() => void>()

function isDismissed() {
  try {
    return !!localStorage.getItem(DISMISSED_KEY)
  } catch {
    return false
  }
}

function subscribeDismissed(onChange: () => void) {
  dismissListeners.add(onChange)
  // Hidden in another tab, or brought back by a server reset.
  const onStorage = (e: StorageEvent) => {
    if (e.key === DISMISSED_KEY || e.key === null) onChange()
  }
  window.addEventListener('storage', onStorage)
  return () => {
    dismissListeners.delete(onChange)
    window.removeEventListener('storage', onStorage)
  }
}

function dismissSetup() {
  try {
    localStorage.setItem(DISMISSED_KEY, '1')
  } catch {
    // Storage blocked: hidden until the page reloads.
  }
  for (const listener of dismissListeners) listener()
}

/**
 * The setup guide's checklist while it is unfinished: null once every step is done, after the
 * owner hides the checklist, or while it loads. The Settings nav badge and the Settings card
 * both read it, so they come and go together.
 */
export function useSetupProgress() {
  const dismissed = useSyncExternalStore(subscribeDismissed, isDismissed)
  const onboarding = useQuery({
    queryKey: ['onboarding'],
    queryFn: () => api.get<Onboarding>('/onboarding'),
    enabled: !dismissed,
  })
  if (dismissed || !onboarding.data) return null
  const list = steps(onboarding.data)
  const done = list.filter((s) => s.done).length
  if (done === list.length) return null
  return { list, done, left: list.length - done }
}

/** The checklist, on the Settings screen. The guide itself is under Help in the sidebar. */
export function SetupCard() {
  const progress = useSetupProgress()
  if (!progress) return null
  const { list, done } = progress

  return (
    <Card className="mb-6 p-4">
      <div className="flex items-start gap-4">
        <div className="min-w-0 flex-1">
          <div className="flex items-baseline gap-2">
            <h2 className="text-sm font-semibold">Finish setting up ModFactory</h2>
            <span className="text-xs text-muted">
              {done} of {list.length} done
            </span>
          </div>
          <ul className="mt-3 flex flex-wrap gap-x-4 gap-y-1.5 text-xs">
            {list.map((s) => (
              <li
                key={s.label}
                className={cx('flex items-center gap-1.5', s.done ? 'text-muted' : 'text-fg')}
              >
                <span
                  className={cx(
                    'flex size-4 items-center justify-center rounded-full border',
                    s.done ? 'border-accent bg-accent text-white' : 'border-line',
                  )}
                >
                  {s.done && <Check className="size-2.5" strokeWidth={3} />}
                </span>
                <span>{s.label}</span>
              </li>
            ))}
          </ul>
        </div>
        <Link
          to="/welcome"
          className="inline-flex shrink-0 items-center gap-1.5 rounded-lg bg-accent px-3 py-1.5 text-sm font-medium text-white hover:brightness-110"
        >
          Continue setup <ArrowRight className="size-3.5" />
        </Link>
        <button
          type="button"
          aria-label="Hide setup checklist"
          title="Hide. The setup guide stays under Help."
          onClick={dismissSetup}
          className="shrink-0 rounded-md p-1 text-muted hover:bg-panel-2 hover:text-fg"
        >
          <X className="size-4" />
        </button>
      </div>
    </Card>
  )
}
