/**
 * Microphone setup: ask Chrome for permission (only a visible page can), pick a device
 * (default: the system's), watch a live level, and test transcription end to end.
 */
import '@/lib/ui.css'
import { api } from '@/lib/api'
import {
  audioConstraints,
  encodeWav,
  getMic,
  pcmFrames,
  queryMicPermission,
  rms,
  Segmenter,
  updateMic,
} from '@/lib/mic'
import { getLink } from '@/lib/storage'

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T

const show = (view: 'ask' | 'blocked' | 'ready') => {
  for (const id of ['ask', 'blocked', 'ready'] as const) $(id).hidden = id !== view
}

const message = (id: string, text: string | null) => {
  const el = $(id)
  el.hidden = !text
  el.textContent = text ?? ''
}

let stopMeter: (() => Promise<void>) | null = null
let heardSomething = false
let silentTimer: ReturnType<typeof setTimeout> | undefined
/** While testing, frames are collected here. */
let testFrames: Float32Array[] | null = null

async function init() {
  const permission = await queryMicPermission()
  await updateMic({ permission })
  $<HTMLInputElement>('enabled').checked = (await getMic()).enabled
  if (permission === 'granted') await showReady()
  else show(permission === 'denied' ? 'blocked' : 'ask')
}

async function allow() {
  message('error', null)
  try {
    const stream = await navigator.mediaDevices.getUserMedia(audioConstraints('default'))
    for (const t of stream.getTracks()) t.stop()
    await updateMic({ permission: 'granted' })
    await showReady()
  } catch (err) {
    const permission = await queryMicPermission()
    await updateMic({ permission })
    if (permission === 'denied' || (err as DOMException).name === 'NotAllowedError') show('blocked')
    else message('error', `Couldn't open the microphone: ${(err as Error).message}`)
  }
}

const cleanLabel = (label: string) =>
  label.replace(/^Default - /, '').replace(/ \([0-9a-f]{4}:[0-9a-f]{4}\)$/i, '')

async function listDevices() {
  const mic = await getMic()
  const inputs = (await navigator.mediaDevices.enumerateDevices()).filter(
    (d) => d.kind === 'audioinput',
  )
  const systemDefault = inputs.find((d) => d.deviceId === 'default')
  const others = inputs.filter((d) => d.deviceId !== 'default' && d.deviceId !== 'communications')
  const select = $<HTMLSelectElement>('device')
  select.replaceChildren()
  const add = (value: string, text: string) => {
    const opt = document.createElement('option')
    opt.value = value
    opt.textContent = text
    select.append(opt)
  }
  add(
    'default',
    systemDefault?.label ? `System default (${cleanLabel(systemDefault.label)})` : 'System default',
  )
  for (const d of others) add(d.deviceId, cleanLabel(d.label) || 'Microphone')
  const chosen = others.some((d) => d.deviceId === mic.deviceId) ? mic.deviceId : 'default'
  select.value = chosen
  const label =
    chosen === 'default'
      ? systemDefault?.label
        ? cleanLabel(systemDefault.label)
        : null
      : cleanLabel(others.find((d) => d.deviceId === chosen)?.label ?? '')
  await updateMic({ deviceId: chosen, label: label || null })
}

async function startMeter() {
  await stopMeter?.()
  stopMeter = null
  heardSomething = false
  $('silent').hidden = true
  clearTimeout(silentTimer)
  silentTimer = setTimeout(() => {
    if (!heardSomething) $('silent').hidden = false
  }, 5000)
  const { deviceId } = await getMic()
  const stream = await navigator.mediaDevices.getUserMedia(audioConstraints(deviceId))
  const bar = $('level')
  stopMeter = await pcmFrames(stream, (frame) => {
    const level = rms(frame)
    bar.style.width = `${Math.min(100, Math.round(level * 600))}%`
    if (level > 0.01 && !heardSomething) {
      heardSomething = true
      $('silent').hidden = true
    }
    testFrames?.push(frame)
  })
}

async function showReady() {
  show('ready')
  await listDevices()
  await startMeter().catch((err) =>
    message('error', `Couldn't open the microphone: ${err.message}`),
  )
}

async function test() {
  const btn = $<HTMLButtonElement>('test')
  btn.disabled = true
  message('test-error', null)
  $('heard').hidden = true
  testFrames = []
  for (let s = 4; s > 0; s--) {
    btn.textContent = `Listening… ${s}`
    await new Promise((r) => setTimeout(r, 1000))
  }
  const frames = testFrames
  testFrames = null
  btn.textContent = 'Checking…'
  try {
    const pcm = new Float32Array(frames.reduce((n, f) => n + f.length, 0))
    let off = 0
    for (const f of frames) {
      pcm.set(f, off)
      off += f.length
    }
    const link = await getLink()
    if (!link.token) {
      message(
        'test-error',
        heardSomething
          ? 'Your microphone works. Link ModCap to ModFactory to test the transcription too.'
          : "ModCap didn't hear anything. Check the microphone above.",
      )
      return
    }
    // Run the same speech detection a recording uses: the test only passes if a recording
    // would pick this voice up too.
    let detected = false
    const seg = new Segmenter(() => {
      detected = true
    })
    for (const f of frames) seg.push(f)
    seg.flush()
    const level = seg.stats().peak
    const res = await api.transcribeTest(link.serverUrl, link.token, encodeWav(pcm))
    if (res.transcription === 'off') {
      message(
        'test-error',
        'Your microphone works, but this ModFactory server has transcription turned off.',
      )
    } else if (!res.text) {
      message('test-error', "Didn't catch any words. Try again, a little closer to the microphone.")
    } else if (!detected) {
      message(
        'test-error',
        `ModCap understood “${res.text}”, but your voice is too quiet for it to notice you talking during a recording (level ${level.toFixed(3)}). Move closer to the microphone, or pick another one above.`,
      )
    } else {
      const heard = $('heard')
      heard.hidden = false
      heard.innerHTML = '<span class="ok">✓ Working.</span> ModCap heard: '
      heard.append(`“${res.text}”`)
    }
  } catch (err) {
    message('test-error', (err as Error).message)
  } finally {
    btn.disabled = false
    btn.textContent = 'Test again'
  }
}

$('allow').addEventListener('click', () => void allow())
$('retry').addEventListener('click', () => void init().then(() => allow()))
$('open-settings').addEventListener('click', () => {
  void browser.tabs.create({
    url: `chrome://settings/content/siteDetails?site=${encodeURIComponent(location.origin)}`,
  })
})
$('device').addEventListener('change', async () => {
  const select = $<HTMLSelectElement>('device')
  const text = select.selectedOptions[0]?.textContent ?? ''
  const label = select.value === 'default' ? text.replace(/^System default \((.*)\)$/, '$1') : text
  await updateMic({ deviceId: select.value, label: label === 'System default' ? null : label })
  await startMeter()
})
$('enabled').addEventListener('change', (e) => {
  void updateMic({ enabled: (e.target as HTMLInputElement).checked })
})
$('test').addEventListener('click', () => void test())
$('done').addEventListener('click', () => window.close())
navigator.mediaDevices.addEventListener('devicechange', () => {
  if (!$('ready').hidden) void listDevices()
})
window.addEventListener('pagehide', () => void stopMeter?.())

void init()
