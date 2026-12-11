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
let lastLocalId: string | null = null
/** "Link another project" was clicked: the link form shows over the recorder. */
let addingProject = false
const NEW_FLOW = '__new'
const LOCAL = 'local'

const shortDate = (ms: number) =>
  new Date(ms).toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  })

/** "Save to": each linked project, then this computer. Rebuilt only when the list changes. */
function renderDestinations(state: PublicState) {
  const select = $<HTMLSelectElement>('dest-select')
  const key = `${state.links.map((l) => `${l.key}=${l.project.name}`).join('|')}`
  if (select.dataset.key !== key) {
    select.dataset.key = key
    const servers = new Set(state.links.map((l) => l.serverUrl))
    const names = state.links.map((l) => l.project.name)
    select.replaceChildren(
      ...state.links.map((l) => {
        // Same project name twice, or several servers: say which server too.
        const twice = names.filter((n) => n === l.project.name).length > 1
        const host = servers.size > 1 || twice ? ` · ${new URL(l.serverUrl).host}` : ''
        return new Option(`${l.project.name}${host}`, l.key)
      }),
      new Option('This computer (files)', LOCAL),
    )
  }
  if (select.value !== state.destination) select.value = state.destination
  // No projects: this computer is the only place, so there is nothing to choose.
  $('dest-box').hidden = state.links.length === 0
}

/** The flow picker. Options are rebuilt only when the flows change, keeping the choice. */
function renderPicker(flows: ExtFlow[] | null, show: boolean) {
  // A server from before flows: ModCap names the capture after the page, as 0.2 did.
  $('flow-box').hidden = !show || flows === null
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

/** What Start recording records: this computer, or a project's flow (chosen or new). */
function chosenTarget(state: PublicState): CaptureTarget | string {
  if (state.destination === LOCAL)
    return { local: true, name: $<HTMLInputElement>('local-name').value.trim() || undefined }
  const linkKey = state.destination
  if (state.flows === null) return { linkKey }
  const select = $<HTMLSelectElement>('flow-select')
  const name = $<HTMLInputElement>('flow-name').value.trim()
  if (state.flows.length && select.value && select.value !== NEW_FLOW)
    return { linkKey, flowId: select.value }
  if (name) return { linkKey, flowName: name }
  return state.flows.length && select.value !== NEW_FLOW
    ? 'Choose the flow you are about to record.'
    : 'Name the task you are about to record, e.g. Add customer.'
}

function render(state: PublicState) {
  $('version').textContent = `v${state.version}`
  const recorder = (state.linked || state.standalone) && !(addingProject && !state.capture)
  $('link-view').hidden = recorder
  $('linked-view').hidden = !recorder
  // Already recording or linked: the link form is for adding a project.
  $('standalone-box').hidden = state.linked || state.standalone
  $('link-cancel').hidden = !(state.linked || state.standalone)

  if (!recorder) return

  const capture = state.capture
  const dest = state.links.find((l) => l.key === state.destination) ?? null
  // While recording, the card says where the recording is going.
  const going = capture
    ? capture.local
      ? null
      : (state.links.find((l) => l.project.name === capture.projectName) ?? dest)
    : dest
  if (going) {
    $('who').textContent = going.participant.name
    $('role').textContent = going.participant.role ?? ''
    $('project').textContent = `Project: ${going.project.name}`
    $('server-label').textContent = going.serverUrl
  } else {
    $('who').textContent = 'This computer'
    $('role').textContent = ''
    $('project').textContent =
      'Recordings are saved as files: a page you can open in any browser, the data as JSON, and PNG screenshots.'
    $('server-label').textContent = ''
  }
  renderDestinations(state)

  const last = !capture ? state.lastCapture : null
  $('last-capture').hidden = !last
  if (last) {
    $('last-count').textContent = `${last.eventCount} events`
    const what = last.flowName ? `Your capture of "${last.flowName}"` : 'It'
    $('last-text').textContent = last.local
      ? last.saved
        ? `Thank you! ${what} is saved in the folder you chose.`
        : `${what} is not saved yet. Choose a folder on this computer to save it in.`
      : `Thank you! ${what} is saved on the ModFactory server${last.projectName && state.links.length > 1 ? `, in ${last.projectName}` : ''}.`
    $('last-title').textContent =
      last.local && !last.saved ? 'Recording finished' : 'Recording saved'
    $('view-capture').hidden = last.local
    $('save-capture').hidden = !last.local || last.saved
    lastCaptureUrl = last.url
    lastLocalId = last.local && !last.saved ? last.id : null
  }
  renderUnsaved(capture ? [] : state.unsaved.filter((u) => u.id !== lastLocalId))
  const requests = capture ? [] : state.requests
  $('requests-box').hidden = !requests.length
  $('requests-title').textContent =
    requests.length > 1 ? `Asked to capture (${requests.length})` : 'Asked to capture'
  renderRequests($('requests'), requests, {
    onStarted: () => void refresh(),
    onError: (message) => showError('capture-error', message),
  })
  const local = state.destination === LOCAL
  $('picker').hidden = !!capture
  $('local-box').hidden = !local
  renderPicker(state.flows, !capture && !local)
  $('how-choose').innerHTML = local
    ? 'Name it below if you like, then click <strong>Start recording</strong>.'
    : "Choose the flow (the task you'll do) below, then click <strong>Start recording</strong>."
  $('unlink').hidden = !dest || !!capture
  $('unlink').textContent = dest ? `Unlink ${dest.project.name}` : 'Unlink'
  $('add-project').textContent = state.linked ? 'Link another project' : 'Link to ModFactory'
  $('add-project').hidden = !!capture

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
    $('capture-flow').textContent = capture.local
      ? `${capture.flowName ? `${capture.flowName} · ` : ''}saving on this computer`
      : `${capture.flowName ?? ''}${capture.projectName && state.links.length > 1 ? ` · ${capture.projectName}` : ''}`
    $('events').textContent =
      `${capture.eventCount} events${capture.pending ? ` · ${capture.pending} sending` : ''}`
  }
  if (!busy) showError('capture-error', state.lastError)
}

/** Local recordings not written to a folder yet, each with Save. */
function renderUnsaved(list: PublicState['unsaved']) {
  $('unsaved-box').hidden = !list.length
  $('unsaved-title').textContent =
    list.length > 1 ? `Not saved yet (${list.length})` : 'Not saved yet'
  const box = $('unsaved')
  const key = list.map((u) => u.id).join(',')
  if (box.dataset.key === key) return
  box.dataset.key = key
  box.replaceChildren(
    ...list.map((u) => {
      const row = document.createElement('div')
      row.className = 'unsaved-row'
      const label = document.createElement('span')
      label.textContent = `${u.name ?? 'Recording'} · ${shortDate(u.startedAt)}`
      const save = document.createElement('button')
      save.type = 'button'
      save.textContent = 'Save'
      save.addEventListener('click', () => void openSave(u.id))
      row.append(label, save)
      return row
    }),
  )
}

async function openSave(captureId: string) {
  await sendToBackground({ type: 'openSave', captureId })
  window.close()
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

/** A connect link, https://<server>/connect?code=…, into the server address and its code. */
function parseConnectLink(text: string): { serverUrl: string; code: string } | null {
  try {
    const url = new URL(text.trim())
    const code = url.searchParams.get('code')
    if (!code || !/^https?:$/.test(url.protocol)) return null
    return { serverUrl: url.origin + url.pathname.replace(/\/connect\/?$/, ''), code }
  } catch {
    return null
  }
}

async function refresh() {
  render(await sendToBackground<PublicState>({ type: 'getState' }))
}

$('link-view').addEventListener('submit', async (e) => {
  e.preventDefault()
  const btn = $<HTMLButtonElement>('link-btn')
  btn.disabled = true
  showError('link-error', null)
  const parsed = parseConnectLink($<HTMLInputElement>('link').value)
  if (!parsed) {
    btn.disabled = false
    showError('link-error', 'Paste the whole connect link from your ModFactory admin.')
    return
  }
  const res = await sendToBackground<Result>({ type: 'link', ...parsed })
  btn.disabled = false
  if (!res.ok) showError('link-error', res.error)
  else {
    addingProject = false
    $<HTMLInputElement>('link').value = ''
  }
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
  if (res.ok && target) {
    $<HTMLInputElement>('flow-name').value = ''
    $<HTMLInputElement>('local-name').value = ''
  }
  await refresh()
})

$('flow-select').addEventListener('change', () => {
  const isNew = $<HTMLSelectElement>('flow-select').value === NEW_FLOW
  $('flow-name').hidden = !isNew
  if (isNew) $('flow-name').focus()
  showError('capture-error', null)
})

$('dest-select').addEventListener('change', async () => {
  showError('capture-error', null)
  await sendToBackground({
    type: 'setDestination',
    destination: $<HTMLSelectElement>('dest-select').value,
  })
  await refresh()
})

$('save-capture').addEventListener('click', () => {
  if (lastLocalId) void openSave(lastLocalId)
})

$('standalone-btn').addEventListener('click', async () => {
  await sendToBackground({ type: 'setStandalone', on: true })
  await refresh()
})

$('add-project').addEventListener('click', async () => {
  addingProject = true
  showError('link-error', null)
  await refresh()
  $('link').focus()
})

$('link-cancel').addEventListener('click', async () => {
  addingProject = false
  showError('link-error', null)
  await refresh()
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
  const state = await sendToBackground<PublicState>({ type: 'getState' })
  const dest = state.links.find((l) => l.key === state.destination)
  if (!dest) return
  if (
    !confirm(
      `Unlink ModCap from ${dest.project.name}? To record for it again, you will need a new invite link from your admin.`,
    )
  )
    return
  await sendToBackground({ type: 'unlink', linkKey: dest.key })
  await refresh()
})

void queryMicPermission().then((state) => sendToBackground({ type: 'micPermission', state }))
void sendToBackground<Result>({ type: 'checkLink' }).then(async (res) => {
  await refresh()
  if (!res.ok) showError('link-error', res.error)
})
setInterval(() => void refresh(), 1000)
