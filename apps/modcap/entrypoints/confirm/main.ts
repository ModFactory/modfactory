/** Extension-owned confirmation window for one-click connect. The requesting page can't script it. */
import '@/lib/ui.css'
import { type PendingConnect, type Result, sendToBackground } from '@/lib/messages'

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T
const requestId = new URLSearchParams(location.search).get('id') ?? ''

const fail = (message: string) => {
  $('body').hidden = true
  $('error').hidden = false
  $('error').textContent = message
}

function isTrustedTransport(url: string) {
  try {
    const u = new URL(url)
    return u.protocol === 'https:' || ['localhost', '127.0.0.1', '[::1]'].includes(u.hostname)
  } catch {
    return false
  }
}

/** "A", "A and B", "A, B and C". */
function list(names: string[]) {
  return names.length < 2
    ? (names[0] ?? '')
    : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`
}

async function main() {
  const res = await sendToBackground<Result<PendingConnect>>({
    type: 'getConnectRequest',
    requestId,
  })
  if (!res.ok) return fail(res.error)
  const { config, replaces, others } = res

  $('server').textContent = config.serverUrl
  $('who').textContent = config.participant
    ? `${config.participant.name}${config.participant.role ? ` (${config.participant.role})` : ''}`
    : 'A participant'
  $('project').textContent = config.project ? `Project: ${config.project.name}` : ''
  $('insecure').hidden = isTrustedTransport(config.serverUrl)
  if (replaces) {
    $('relink').hidden = false
    $('relink').textContent =
      `ModCap is already linked to this project, as ${replaces.participantName}. This link replaces that one.`
  } else if (others.length) {
    $('also').hidden = false
    $('also').textContent =
      `ModCap stays linked to ${list(others)} too. When you record, you choose which project it goes to.`
  }
  $('body').hidden = false

  $('accept').addEventListener('click', async () => {
    $<HTMLButtonElement>('accept').disabled = true
    const result = await sendToBackground<Result>({
      type: 'connectDecision',
      requestId,
      accept: true,
    })
    if (result.ok) window.close()
    else fail(result.error)
  })
  $('cancel').addEventListener('click', async () => {
    await sendToBackground({ type: 'connectDecision', requestId, accept: false })
    window.close()
  })
}

void main()
