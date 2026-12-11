/** The participant's capture requests, as the popup and the request window list them. */
import { type LinkedRequest, type Result, sendToBackground } from './messages'

const ago = (iso: string) => {
  const min = Math.round((Date.now() - new Date(iso).getTime()) / 60_000)
  if (min < 1) return 'just now'
  if (min < 60) return `${min} min ago`
  const h = Math.round(min / 60)
  if (h < 24) return `${h} h ago`
  const d = Math.round(h / 24)
  return `${d} day${d === 1 ? '' : 's'} ago`
}

function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  props: Partial<HTMLElementTagNameMap[K]> = {},
  ...children: (Node | string)[]
) {
  const node = Object.assign(document.createElement(tag), props)
  node.append(...children)
  return node
}

/**
 * Render the requests into `list`, each with Start recording and Decline.
 * `onStarted` runs once a capture has started (so a window can close).
 */
export function renderRequests(
  list: HTMLElement,
  requests: LinkedRequest[],
  opts: { onStarted: () => void; onError: (message: string | null) => void },
) {
  // Linked to several projects: say which one asked.
  const showProject = new Set(requests.map((r) => r.linkKey)).size > 1
  // Re-rendering every second would eat clicks: only rebuild when the list changed.
  const key = requests.map((r) => `${r.id}:${r.status}`).join(',')
  if (list.dataset.key === key) return
  list.dataset.key = key
  list.replaceChildren(
    ...requests.map((r) => {
      const start = el('button', { type: 'button', textContent: 'Start recording' })
      const decline = el('button', {
        type: 'button',
        className: 'secondary',
        textContent: 'Decline',
        title: "Tell your admin you won't capture this one",
      })
      start.addEventListener('click', async () => {
        start.disabled = decline.disabled = true
        start.textContent = 'Starting…'
        opts.onError(null)
        const res = await sendToBackground<Result>({
          type: 'startCapture',
          target: { linkKey: r.linkKey, requestId: r.id },
        })
        if (res.ok) return opts.onStarted()
        start.disabled = decline.disabled = false
        start.textContent = 'Start recording'
        opts.onError(res.error)
      })
      decline.addEventListener('click', async () => {
        if (!confirm(`Decline capturing "${r.flow.name}"? Your admin will see that you declined.`))
          return
        start.disabled = decline.disabled = true
        const res = await sendToBackground<Result>({
          type: 'declineRequest',
          linkKey: r.linkKey,
          requestId: r.id,
        })
        start.disabled = decline.disabled = false
        opts.onError(res.ok ? null : res.error)
      })
      return el(
        'div',
        { className: 'card request' },
        ...(showProject
          ? [el('div', { className: 'muted small', textContent: r.projectName })]
          : []),
        el('strong', { textContent: r.flow.name }),
        ...(r.flow.description
          ? [el('div', { className: 'muted small', textContent: r.flow.description })]
          : []),
        ...(r.note ? [el('p', { className: 'note', textContent: r.note })] : []),
        el('div', {
          className: 'muted small',
          textContent: `Asked ${r.requestedBy ? `by ${r.requestedBy} ` : ''}${ago(r.createdAt)}${
            r.status === 'in_progress' ? ' · started, not finished' : ''
          }`,
        }),
        el('div', { className: 'actions' }, start, decline),
      )
    }),
  )
}
