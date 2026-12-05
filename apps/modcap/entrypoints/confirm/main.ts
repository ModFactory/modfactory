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

async function main() {
  const res = await sendToBackground<Result<PendingConnect>>({
    type: 'getConnectRequest',
    requestId,
  })
  if (!res.ok) return fail(res.error)
  const { config, alreadyLinked } = res

  $('server').textContent = config.serverUrl
  $('who').textContent = config.participant
    ? `${config.participant.name}${config.participant.role ? ` (${config.participant.role})` : ''}`
    : `Participant code ${config.code}`
  $('project').textContent = config.project ? `Project: ${config.project.name}` : ''
  $('insecure').hidden = isTrustedTransport(config.serverUrl)
  if (alreadyLinked) {
    $('relink').hidden = false
    $('relink').textContent =
      `This replaces the current link${alreadyLinked.participantName ? ` (${alreadyLinked.participantName})` : ''} to ${alreadyLinked.serverUrl}.`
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
