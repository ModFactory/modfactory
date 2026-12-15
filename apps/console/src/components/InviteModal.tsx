import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Mail, Send, X } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { api, type EmailStatus, type Invite, type Participant } from '../lib/api.ts'
import { Button, CopyButton, cx, ErrorText, Input } from './ui.tsx'

/** A mailto: link that opens a new email in the admin's own mail app, ready to send. */
const mailto = (to: string, subject: string, body: string) =>
  `mailto:${encodeURIComponent(to)}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`

const label = 'mb-1 block text-xs font-medium text-muted'

/**
 * A participant's new connect link, as a draft invite. The admin can edit it, then send it
 * from here when the server can send email, or copy it and send it themselves. Nothing is
 * sent until they say so.
 */
export function InviteModal({ invite, onClose }: { invite: Invite; onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null)
  // No close() on unmount: removing the dialog takes it off the screen (see ScreenshotModal).
  useEffect(() => {
    if (ref.current && !ref.current.open) ref.current.showModal()
  }, [])
  const close = () => ref.current?.close()
  const qc = useQueryClient()
  const { participant, project } = invite

  const emailStatus = useQuery({
    queryKey: ['email-status'],
    queryFn: () => api.get<EmailStatus>('/email'),
  })
  const canEmail = emailStatus.data?.configured === true
  const [choice, setChoice] = useState<'email' | 'yourself' | null>(null)
  const how = canEmail ? (choice ?? 'email') : 'yourself'

  const [to, setTo] = useState(participant.email ?? '')
  const [subject, setSubject] = useState(invite.message.subject)
  const [text, setText] = useState(invite.message.text)
  const hasLink = text.includes(invite.url)

  const send = useMutation({
    mutationFn: () =>
      api.post<{ participant: Participant }>(`/participants/${participant.id}/invite/email`, {
        code: invite.code,
        to,
        subject,
        text,
      }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['project', project.id] }),
  })

  const expires = new Date(invite.expiresAt).toLocaleDateString(undefined, {
    weekday: 'long',
    month: 'long',
    day: 'numeric',
  })
  const footnote = (
    <p className="text-xs text-muted">
      The link works once and expires on {expires}. Inviting {participant.name} again makes a new
      link and turns this one off.
    </p>
  )

  return (
    <dialog
      ref={ref}
      aria-labelledby="invite-title"
      onClose={onClose}
      className="m-auto w-[min(38rem,calc(100vw-2rem))] rounded-xl border border-line bg-panel p-0 text-fg shadow-2xl backdrop:bg-black/60"
    >
      <div className="flex items-start justify-between gap-4 border-b border-line px-5 py-4">
        <div className="min-w-0">
          <h2 id="invite-title" className="truncate font-semibold">
            {send.isSuccess ? `Invite sent to ${participant.name}` : `Invite ${participant.name}`}
          </h2>
          <p className="truncate text-sm text-muted">to capture for {project.name}</p>
        </div>
        <button
          type="button"
          aria-label="Close"
          onClick={close}
          className="rounded-md p-1 text-muted hover:bg-panel-2 hover:text-fg"
        >
          <X className="size-4" />
        </button>
      </div>

      {send.isSuccess ? (
        <div className="space-y-4 px-5 py-4">
          <p className="rounded-lg border border-emerald-500/40 bg-emerald-500/10 px-3 py-2 text-sm">
            Emailed to <strong>{to}</strong>. If it doesn't arrive, copy the link and send it
            another way.
          </p>
          <div className="flex flex-wrap items-center gap-2">
            <Button onClick={close}>Done</Button>
            <CopyButton text={invite.url} label="Copy link only" />
          </div>
          {footnote}
        </div>
      ) : (
        <form
          className="space-y-4 px-5 py-4"
          onSubmit={(e) => {
            e.preventDefault()
            if (how === 'email') send.mutate()
          }}
        >
          {canEmail ? (
            <div className="inline-flex rounded-lg border border-line bg-bg p-0.5 text-sm">
              {(
                [
                  ['email', 'Send from ModFactory'],
                  ['yourself', 'Send it yourself'],
                ] as const
              ).map(([value, text]) => (
                <button
                  key={value}
                  type="button"
                  aria-pressed={how === value}
                  onClick={() => setChoice(value)}
                  className={cx(
                    'rounded-md px-3 py-1 font-medium transition',
                    how === value ? 'bg-panel-2 text-fg shadow-sm' : 'text-muted hover:text-fg',
                  )}
                >
                  {text}
                </button>
              ))}
            </div>
          ) : (
            emailStatus.isSuccess && (
              <p className="rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-sm">
                This server can't send email, so send this invite yourself, by email or chat.
                Settings shows how to set up email.
              </p>
            )
          )}

          <div className="grid grid-cols-[1fr_1.4fr] gap-3">
            <div>
              <label htmlFor="invite-to" className={label}>
                To
              </label>
              <Input
                id="invite-to"
                type="email"
                value={to}
                onChange={(e) => setTo(e.target.value)}
                placeholder="name@example.com"
                required={how === 'email'}
              />
            </div>
            <div>
              <label htmlFor="invite-subject" className={label}>
                Subject
              </label>
              <Input
                id="invite-subject"
                value={subject}
                onChange={(e) => setSubject(e.target.value)}
                required={how === 'email'}
              />
            </div>
          </div>
          {how === 'email' && !participant.email && (
            <p className="-mt-2 text-xs text-muted">
              Sending saves this as {participant.name}'s email address.
            </p>
          )}

          <div>
            <label htmlFor="invite-text" className={label}>
              Message
            </label>
            <textarea
              id="invite-text"
              value={text}
              onChange={(e) => setText(e.target.value)}
              rows={12}
              className="w-full resize-y rounded-lg border border-line bg-bg px-3 py-2 text-sm leading-relaxed outline-none focus:border-accent"
            />
            {!hasLink && (
              <p className="mt-1 text-xs text-red-700 dark:text-red-400">
                The message no longer has the connect link.{' '}
                <button
                  type="button"
                  className="underline hover:text-fg"
                  onClick={() => setText((t) => `${t.trimEnd()}\n\n${invite.url}\n`)}
                >
                  Add it back
                </button>
              </p>
            )}
          </div>

          {how === 'email' ? (
            <div className="space-y-2">
              <Button type="submit" loading={send.isPending} disabled={!hasLink}>
                <Send className="size-3.5" /> Send email
              </Button>
              {send.error && (
                <div className="text-sm">
                  <ErrorText error={send.error} />
                  <button
                    type="button"
                    className="text-muted underline hover:text-fg"
                    onClick={() => setChoice('yourself')}
                  >
                    Send it yourself instead
                  </button>
                </div>
              )}
            </div>
          ) : (
            <div className="flex flex-wrap items-center gap-2">
              <CopyButton text={text} label="Copy message" variant="primary" />
              <CopyButton text={invite.url} label="Copy link only" />
              <a
                href={mailto(to, subject, text)}
                className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-line bg-panel-2 px-3 py-1.5 text-sm font-medium transition hover:border-muted/50"
              >
                <Mail className="size-3.5" /> Open in email app
              </a>
            </div>
          )}

          {footnote}
        </form>
      )}
    </dialog>
  )
}
