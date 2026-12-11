import '@/lib/ui.css'
import type { ExtFlow } from '@modfactory/shared'
import { type CaptureTarget, type PublicState, type Result, sendToBackground } from '@/lib/messages'
import { queryMicPermission } from '@/lib/mic'
import { renderRequests } from '@/lib/requests'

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
let lastCaptureUrl: string | null = null
const NEW_FLOW = '__new'

/** The flow picker. Options are rebuilt only when the flows change, keeping the choice. */
function renderPicker(flows: ExtFlow[] | null, show: boolean) {
  // A server from before flows: ModCap names the capture after the page, as 0.2 did.
  $('picker').hidden = !show || flows === null
  if (!flows) return
  const select = $<HTMLSelectElement>('flow-select')
  const name = $<HTMLInputElement>('flow-name')
  const key = flows.map((f) => f.id).join(',')
  if (select.dataset.key !== key) {
    const chosen = select.value
    select.dataset.key = key
    select.replaceChildren(
      new Option('Choose a flow…', ''),
      ...flows.map((f) => new Option(f.name, f.id)),
      new Option('New flow…', NEW_FLOW),
    )
    const first = select.options[0]
    if (first) first.disabled = true
    select.value = [...select.options].some((o) => o.value === chosen) ? chosen : ''
  }
  // No flows yet: just name it.
  select.hidden = flows.length === 0
  name.hidden = flows.length > 0 && select.value !== NEW_FLOW
  $('flow-label').textContent = flows.length
    ? 'Which flow are you recording?'
    : 'What task are you recording?'
}

/** What Start recording records: the chosen flow, or a new one by name. */
function chosenTarget(state: PublicState): CaptureTarget | string {
  if (state.flows === null) return {}
  const select = $<HTMLSelectElement>('flow-select')
  const name = $<HTMLInputElement>('flow-name').value.trim()
  if (state.flows.length && select.value && select.value !== NEW_FLOW)
    return { flowId: select.value }
  if (name) return { flowName: name }
  return state.flows.length && select.value !== NEW_FLOW
    ? 'Choose the flow you are about to record.'
    : 'Name the task you are about to record, e.g. Add customer.'
}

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

  const capture = state.capture
  const last = !capture ? state.lastCapture : null
  $('last-capture').hidden = !last
  if (last) {
    $('last-count').textContent = `${last.eventCount} events`
    $('last-text').textContent = last.flowName
      ? `Thank you! Your capture of "${last.flowName}" is saved on the ModFactory server.`
      : "Thank you! It's saved on the ModFactory server."
    lastCaptureUrl = last.url
  }
  const requests = capture ? [] : state.requests
  $('requests-box').hidden = !requests.length
  $('requests-title').textContent =
    requests.length > 1 ? `Asked to capture (${requests.length})` : 'Asked to capture'
  renderRequests($('requests'), requests, {
    onStarted: () => void refresh(),
    onError: (message) => showError('capture-error', message),
  })
  renderPicker(state.flows, !capture)

  $('rec').hidden = !capture
  $('capture-stats').hidden = !capture
  const btn = $<HTMLButtonElement>('capture-btn')
  btn.textContent = busy
    ? capture
      ? 'Saving your recording…'
      : 'Starting…'
    : capture
      ? 'Stop recording'
      : last
        ? 'Start another recording'
        : 'Start recording'
  btn.className = capture ? 'stop' : last || requests.length ? 'secondary' : ''
  btn.disabled = busy
  $('how-to').hidden = !!capture || !!last || requests.length > 0
  $('recording-tips').hidden = !capture
  renderMic(state)
  if (capture) {
    $('timer').textContent = fmt(Date.now() - capture.startedAt)
    $('capture-flow').textContent = capture.flowName ?? ''
    $('events').textContent =
      `${capture.eventCount} events${capture.pending ? ` · ${capture.pending} sending` : ''}`
  }
  if (!busy) showError('capture-error', state.lastError)
}

function renderMic(state: PublicState) {
  const { mic, capture } = state
  const dot = $('mic-dot')
  const name = mic.label ?? 'your default microphone'
  let text: string
  let warn: string | null = null
  if (capture && mic.live) {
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
    else if (mic.hearing === 'quiet' && !mic.clips && Date.now() - capture.startedAt > 15_000)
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
    warn = capture
      ? null
      : 'Set up your microphone first, so your comments are recorded with your clicks.'
  }
  if (capture && mic.error) warn = mic.error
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

$('capture-btn').addEventListener('click', async () => {
  const state = await sendToBackground<PublicState>({ type: 'getState' })
  const target = state.capture ? null : chosenTarget(state)
  if (typeof target === 'string') {
    showError('capture-error', target)
    return
  }
  busy = true
  render(state)
  const res = await sendToBackground<Result>(
    target ? { type: 'startCapture', target } : { type: 'stopCapture' },
  )
  busy = false
  showError('capture-error', res.ok ? null : res.error)
  if (res.ok && target) $<HTMLInputElement>('flow-name').value = ''
  await refresh()
})

$('flow-select').addEventListener('change', () => {
  const isNew = $<HTMLSelectElement>('flow-select').value === NEW_FLOW
  $('flow-name').hidden = !isNew
  if (isNew) $('flow-name').focus()
  showError('capture-error', null)
})

$('view-capture').addEventListener('click', async () => {
  if (!lastCaptureUrl) return
  await browser.tabs.create({ url: lastCaptureUrl })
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
