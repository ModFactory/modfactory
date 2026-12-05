import '@/lib/ui.css'
import { type PublicState, type Result, sendToBackground } from '@/lib/messages'
import { queryMicPermission } from '@/lib/mic'

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T

const showError = (id: string, message: string | null) => {
  const el = $(id)
  el.hidden = !message
  el.textContent = message ?? ''
}

const fmt = (ms: number) => {
  const s = Math.max(0, Math.floor(ms / 1000))
  const mm = String(Math.floor(s / 60)).padStart(2, '0')
  const ss = String(s % 60).padStart(2, '0')
  return s >= 3600 ? `${Math.floor(s / 3600)}:${mm.slice(-2)}:${ss}` : `${mm}:${ss}`
}

let busy = false
let lastFlowUrl: string | null = null

function render(state: PublicState) {
  $('version').textContent = `v${state.version}`
  $('link-view').hidden = state.linked
  $('linked-view').hidden = !state.linked

  if (!state.linked) {
    const server = $<HTMLInputElement>('server')
    if (!server.value) server.value = state.serverUrl
    return
  }

  $('who').textContent = state.participant?.name ?? 'Participant'
  $('role').textContent = state.participant?.role ?? ''
  $('project').textContent = state.project ? `Project: ${state.project.name}` : ''
  $('server-label').textContent = state.serverUrl

  const flow = state.flow
  const last = !flow ? state.lastFlow : null
  $('last-flow').hidden = !last
  if (last) {
    $('last-count').textContent = `${last.eventCount} events`
    lastFlowUrl = last.url
  }
  $('rec').hidden = !flow
  $('flow-stats').hidden = !flow
  const btn = $<HTMLButtonElement>('flow-btn')
  btn.textContent = busy
    ? flow
      ? 'Saving your recording…'
      : 'Starting…'
    : flow
      ? 'Stop recording'
      : last
        ? 'Start another recording'
        : 'Start recording'
  btn.className = flow ? 'stop' : last ? 'secondary' : ''
  btn.disabled = busy
  $('how-to').hidden = !!flow || !!last
  $('recording-tips').hidden = !flow
  renderMic(state)
  if (flow) {
    $('timer').textContent = fmt(Date.now() - flow.startedAt)
    $('events').textContent =
      `${flow.eventCount} events${flow.pending ? ` · ${flow.pending} sending` : ''}`
  }
  if (!busy) showError('flow-error', state.lastError)
}

function renderMic(state: PublicState) {
  const { mic, flow } = state
  const dot = $('mic-dot')
  const name = mic.label ?? 'your default microphone'
  let text: string
  let warn: string | null = null
  if (flow && mic.live) {
    dot.className = mic.hearing === 'no-audio' ? 'dot bad' : 'dot live'
    text =
      mic.hearing === 'yes' || mic.clips
        ? `Hearing you ✓ · ${name}`
        : mic.hearing === 'no-audio'
          ? `No sound from ${name}`
          : `Listening · ${name}`
    if (mic.hearing === 'no-audio')
      warn =
        "ModCap isn't getting any sound from your microphone. Check it isn't muted, or click Change to pick another one."
    else if (mic.hearing === 'quiet' && !mic.clips && Date.now() - flow.startedAt > 15_000)
      warn = "ModCap can't hear you yet. Talk a little louder or closer to the microphone."
  } else if (mic.status === 'ready') {
    dot.className = 'dot on'
    text = `Voice: ${name}`
  } else if (mic.status === 'off') {
    dot.className = 'dot'
    text = 'Voice recording is off'
  } else {
    dot.className = 'dot bad'
    text = mic.status === 'blocked' ? 'Microphone blocked' : 'Microphone not set up'
    warn = flow
      ? null
      : 'Set up your microphone first, so your comments are recorded with your clicks.'
  }
  if (flow && mic.error) warn = mic.error
  $('mic-text').textContent = text
  $('mic-setup').textContent = mic.status === 'ready' || mic.status === 'off' ? 'Change' : 'Set up'
  showError('mic-warn', warn)
}

async function refresh() {
  render(await sendToBackground<PublicState>({ type: 'getState' }))
}

$('link-view').addEventListener('submit', async (e) => {
  e.preventDefault()
  const btn = $<HTMLButtonElement>('link-btn')
  btn.disabled = true
  showError('link-error', null)
  const res = await sendToBackground<Result>({
    type: 'link',
    code: $<HTMLInputElement>('code').value,
    serverUrl: $<HTMLInputElement>('server').value,
  })
  btn.disabled = false
  if (!res.ok) showError('link-error', res.error)
  await refresh()
})

$('flow-btn').addEventListener('click', async () => {
  const state = await sendToBackground<PublicState>({ type: 'getState' })
  busy = true
  render(state)
  const res = await sendToBackground<Result>({ type: state.flow ? 'stopFlow' : 'startFlow' })
  busy = false
  showError('flow-error', res.ok ? null : res.error)
  await refresh()
})

$('view-flow').addEventListener('click', async () => {
  if (!lastFlowUrl) return
  await browser.tabs.create({ url: lastFlowUrl })
  window.close()
})

$('mic-setup').addEventListener('click', async () => {
  await sendToBackground({ type: 'openMicSetup' })
  window.close()
})

$('unlink').addEventListener('click', async () => {
  if (!confirm('Unlink this browser from ModFactory? You will need your participant code again.'))
    return
  await sendToBackground({ type: 'unlink' })
  await refresh()
})

void queryMicPermission().then((state) => sendToBackground({ type: 'micPermission', state }))
void sendToBackground<Result>({ type: 'checkLink' }).then(async (res) => {
  await refresh()
  if (!res.ok) showError('link-error', res.error)
})
setInterval(() => void refresh(), 1000)
