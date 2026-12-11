/**
 * Isolated-world content script on every page. Two jobs:
 *  1. On a ModFactory /connect page, answer the page and relay "Connect" to the
 *     background, which asks the user to confirm before saving anything.
 *  2. While this tab is being captured, record clicks, inputs and page loads, and
 *     forward network/navigation events from the main-world hook script.
 */
import { CONNECT_META_NAME, PAGE_MSG, type PageMessage } from '@modfactory/shared'
import { FROM_ISOLATED, FROM_MAIN, type MainToIsolated } from '@/lib/bridge'
import {
  type CaptureStatus,
  type PublicState,
  type Result,
  sendToBackground,
  type TabEvent,
  type TabPush,
} from '@/lib/messages'
import { createRecordingBar } from '@/lib/recordingBar'
import { clickTarget, cssSelector, fieldLabel, isSensitive, visibleText } from '@/lib/selector'

export default defineContentScript({
  matches: ['<all_urls>'],
  runAt: 'document_start',
  main(ctx) {
    setupConnectPage()

    /* ----------------------------- capture ----------------------------- */

    let capturing = false
    let pending: TabEvent[] = []
    let flushTimer: ReturnType<typeof setTimeout> | undefined
    let loadSent = false

    const tellMain = () => window.postMessage({ source: FROM_ISOLATED, capturing }, location.origin)

    const send = () => {
      flushTimer = undefined
      if (!pending.length || !ctx.isValid) return
      const events = pending
      pending = []
      void sendToBackground({ type: 'capture', events }).catch(() => {})
    }

    const record = (event: TabEvent) => {
      if (!capturing) return
      pending.push(event)
      // Clicks go out fast (they trigger a screenshot); everything else is batched briefly.
      if (event.type === 'click' || pending.length >= 50) send()
      else if (flushTimer === undefined) flushTimer = setTimeout(send, 500)
    }

    const recordLoad = () => {
      if (loadSent || !capturing) return
      loadSent = true
      record({
        type: 'navigation',
        kind: 'load',
        url: location.href,
        title: document.title,
        ts: Date.now(),
      })
    }

    const bar = createRecordingBar(
      async () => {
        const res = await sendToBackground<Result>({ type: 'stopCapture' }).catch(() => null)
        return !!res?.ok
      },
      async () => {
        const { mic, capture } = await sendToBackground<PublicState>({ type: 'getState' })
        const early = !capture || Date.now() - capture.startedAt < 15_000
        if (mic.status === 'off') return null
        if (!mic.live)
          return mic.error
            ? { tone: 'warn', text: "⚠ Your voice isn't being recorded.", fix: true }
            : null
        if (mic.hearing === 'no-audio')
          return { tone: 'warn', text: '⚠ No sound from your microphone.', fix: true }
        if (mic.hearing === 'yes' || mic.clips) return { tone: 'ok', text: '🎙 Hearing you' }
        if (mic.hearing === 'quiet' && !early)
          return { tone: 'warn', text: "🎙 Can't hear you yet. Speak up a little" }
        return { tone: 'muted', text: '🎙 Listening…' }
      },
      () => void sendToBackground({ type: 'openMicSetup' }).catch(() => {}),
    )
    const showBar = (startedAt: number) => {
      if (document.body) bar.show(startedAt)
      else document.addEventListener('DOMContentLoaded', () => bar.show(startedAt), { once: true })
    }

    const setCapturing = (status: CaptureStatus) => {
      const was = capturing
      capturing = status.capturing
      tellMain()
      if (capturing && status.startedAt) showBar(status.startedAt)
      if (!capturing && bar.isShown()) bar.hide(was)
      if (capturing) {
        if (document.readyState === 'loading')
          document.addEventListener('DOMContentLoaded', recordLoad, { once: true })
        else recordLoad()
      }
    }

    void sendToBackground<CaptureStatus>({ type: 'captureStatus' })
      .then(setCapturing)
      .catch(() => setCapturing({ capturing: false, startedAt: null }))

    browser.runtime.onMessage.addListener((msg: TabPush, _sender, sendResponse) => {
      if (msg?.type === 'captureStatus') setCapturing(msg)
      if (msg?.type === 'concealBar') {
        bar.conceal(msg.hidden)
        if (!msg.hidden) return
        // Answer once the page has painted without the bar (two frames), so the screenshot
        // doesn't catch it.
        let answered = false
        const answer = () => {
          if (answered) return
          answered = true
          sendResponse({ ok: true })
        }
        requestAnimationFrame(() => requestAnimationFrame(answer))
        setTimeout(answer, 150)
        return true
      }
    })

    document.addEventListener(
      'click',
      (e) => {
        if (!capturing || !(e.target instanceof Element) || bar.contains(e.target)) return
        const el = clickTarget(e.target)
        record({
          type: 'click',
          selector: cssSelector(el),
          text: isSensitive(el as HTMLElement) ? undefined : visibleText(el),
          x: Math.round(e.clientX),
          y: Math.round(e.clientY),
          url: location.href,
          ts: Date.now(),
        })
      },
      true,
    )

    document.addEventListener(
      'change',
      (e) => {
        const el = e.target
        if (
          !capturing ||
          !(
            el instanceof HTMLInputElement ||
            el instanceof HTMLSelectElement ||
            el instanceof HTMLTextAreaElement
          )
        )
          return
        const masked = isSensitive(el)
        const value =
          el instanceof HTMLInputElement && (el.type === 'checkbox' || el.type === 'radio')
            ? String(el.checked)
            : el instanceof HTMLSelectElement
              ? (el.selectedOptions[0]?.text ?? el.value)
              : el.value
        record({
          type: 'input',
          selector: cssSelector(el),
          label: fieldLabel(el),
          inputType: el instanceof HTMLInputElement ? el.type : el.tagName.toLowerCase(),
          value: masked ? undefined : value.slice(0, 5000),
          masked,
          url: location.href,
          ts: Date.now(),
        })
      },
      true,
    )

    window.addEventListener('message', (e: MessageEvent<MainToIsolated>) => {
      if (e.source !== window || e.data?.source !== FROM_MAIN || !e.data.event) return
      record(e.data.event)
    })

    window.addEventListener('pagehide', send)
  },
})

/** The /connect handshake. Does nothing on pages without the ModFactory meta tag. */
function setupConnectPage() {
  const readConfig = (): unknown => {
    const meta = document.querySelector(`meta[name="${CONNECT_META_NAME}"]`)
    if (!meta) return undefined
    try {
      return JSON.parse(meta.getAttribute('content') ?? '')
    } catch {
      return undefined
    }
  }

  const reply = (msg: Extract<PageMessage, { source: 'modcap' }>) =>
    window.postMessage(msg, location.origin)

  window.addEventListener('message', async (e: MessageEvent<PageMessage>) => {
    if (e.source !== window || e.data?.source !== 'modfactory-page') return
    const config = readConfig()
    if (config === undefined) return

    if (e.data.type === PAGE_MSG.ping) {
      const state = await sendToBackground<PublicState>({ type: 'getState' })
      // No serverUrl in the reply: any page can carry the meta tag, so don't reveal where we're linked.
      reply({
        source: 'modcap',
        type: PAGE_MSG.hello,
        version: state.version,
        linked: state.linked,
        mic: state.mic.status,
        micLabel: state.mic.label,
      })
    }

    if (e.data.type === PAGE_MSG.openMicSetup) {
      await sendToBackground({ type: 'openMicSetup' })
    }

    if (e.data.type === PAGE_MSG.connect) {
      const result = await sendToBackground<Result<{ participantName: string }>>({
        type: 'connectRequest',
        config,
      })
      reply(
        result.ok
          ? {
              source: 'modcap',
              type: PAGE_MSG.connectResult,
              ok: true,
              participantName: result.participantName,
            }
          : { source: 'modcap', type: PAGE_MSG.connectResult, ok: false, error: result.error },
      )
    }
  })
}
