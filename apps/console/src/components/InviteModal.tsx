import { Mail, X } from 'lucide-react'
import { type ReactNode, useEffect, useRef } from 'react'
import type { Invite } from '../lib/api.ts'
import { Button, CopyButton, cx } from './ui.tsx'

/** A mailto: link that opens a new email in the admin's own mail app, ready to send. */
const mailto = (to: string | null, subject: string, body: string) =>
  `mailto:${to ? encodeURIComponent(to) : ''}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`

const TONE = {
  ok: 'border-emerald-500/40 bg-emerald-500/10',
  warn: 'border-amber-500/40 bg-amber-500/10',
  error: 'border-red-500/40 bg-red-500/10',
}

/** What happened to the email, and what the admin should do about it. */
function notice({ email, participant }: Invite): { tone: keyof typeof TONE; text: ReactNode } {
  switch (email.status) {
    case 'sent':
      return {
        tone: 'ok',
        text: (
          <>
            Emailed to <strong>{email.to}</strong>. If it doesn't arrive, copy the link or the
            message below and send it another way.
          </>
        ),
      }
    case 'no_address':
      return {
        tone: 'warn',
        text: `${participant.name} has no email address, so send this yourself. Add one with Edit to have invites emailed.`,
      }
    case 'failed':
      return {
        tone: 'error',
        text: `The email to ${email.to} wasn't sent: ${email.error.replace(/[.!]?\s*$/, '.')} The link still works, so send it yourself.`,
      }
    default:
      return {
        tone: 'warn',
        text: "This server can't send email, so send this invite yourself, by email or chat. Settings shows how to set up email.",
      }
  }
}

/**
 * A participant's new connect link, as an invite. The server emails it when it can; otherwise
 * the admin copies the message or opens it in their own mail app.
 */
export function InviteModal({ invite, onClose }: { invite: Invite; onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null)
  // No close() on unmount: removing the dialog takes it off the screen (see ScreenshotModal).
  useEffect(() => {
    if (ref.current && !ref.current.open) ref.current.showModal()
  }, [])
  const { participant, project, message } = invite
  const sent = invite.email.status === 'sent'
  const n = notice(invite)
  const expires = new Date(invite.expiresAt).toLocaleDateString(undefined, {
    weekday: 'long',
    month: 'long',
    day: 'numeric',
  })

  return (
    <dialog
      ref={ref}
      aria-labelledby="invite-title"
      onClose={onClose}
      className="m-auto w-[min(36rem,calc(100vw-2rem))] rounded-xl border border-line bg-panel p-0 text-fg shadow-2xl backdrop:bg-black/60"
    >
      <div className="flex items-start justify-between gap-4 border-b border-line px-5 py-4">
        <div className="min-w-0">
          <h2 id="invite-title" className="truncate font-semibold">
            {sent ? `Invite sent to ${participant.name}` : `Invite ${participant.name}`}
          </h2>
          <p className="truncate text-sm text-muted">to capture for {project.name}</p>
        </div>
        <button
          type="button"
          aria-label="Close"
          onClick={() => ref.current?.close()}
          className="rounded-md p-1 text-muted hover:bg-panel-2 hover:text-fg"
        >
          <X className="size-4" />
        </button>
      </div>

      <div className="space-y-4 px-5 py-4">
        <p className={cx('rounded-lg border px-3 py-2 text-sm', TONE[n.tone])}>{n.text}</p>

        <div className="overflow-hidden rounded-lg border border-line bg-bg text-sm">
          <dl className="divide-y divide-line border-b border-line text-xs">
            <div className="flex gap-3 px-3 py-2">
              <dt className="w-14 shrink-0 text-muted">To</dt>
              <dd className="min-w-0 truncate">{participant.email ?? participant.name}</dd>
            </div>
            <div className="flex gap-3 px-3 py-2">
              <dt className="w-14 shrink-0 text-muted">Subject</dt>
              <dd className="min-w-0 truncate">{message.subject}</dd>
            </div>
          </dl>
          <p className="max-h-64 overflow-y-auto px-3 py-3 break-words whitespace-pre-wrap">
            {message.text}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {sent && <Button onClick={() => ref.current?.close()}>Done</Button>}
          <CopyButton
            text={message.text}
            label="Copy message"
            variant={sent ? 'outline' : 'primary'}
          />
          <CopyButton text={invite.url} label="Copy link only" />
          {!sent && (
            <a
              href={mailto(participant.email, message.subject, message.text)}
              className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-line bg-panel-2 px-3 py-1.5 text-sm font-medium transition hover:border-muted/50"
            >
              <Mail className="size-3.5" /> Open in email app
            </a>
          )}
        </div>

        <p className="text-xs text-muted">
          The link works once and expires on {expires}. Inviting {participant.name} again makes a
          new link and turns this one off.
        </p>
      </div>
    </dialog>
  )
}
