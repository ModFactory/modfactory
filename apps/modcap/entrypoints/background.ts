import { type CaptureEvent, ConnectConfig } from '@modfactory/shared'
import { ApiError, api, normalizeServerUrl } from '@/lib/api'
import type {
  BgRequest,
  CaptureStatus,
  MicHealth,
  OffscreenRequest,
  PendingConnect,
  PublicState,
  Result,
  TabEvent,
  TabPush,
} from '@/lib/messages'
import { type Clip, getMic, HEARD_LEVEL, micStatus, openMicSetup, updateMic } from '@/lib/mic'
import {
  type FlowState,
  getFlow,
  getLastFlow,
  getLink,
  type LinkState,
  loadQueue,
  saveQueue,
  setFlow,
  setLastFlow,
  setLink,
} from '@/lib/storage'

type QueuedEvent = CaptureEvent & { seq: number }

const FLUSH_DELAY_MS = 2000
const FLUSH_AT = 100
const MAX_BATCH = 100
const MAX_SCREENSHOTS_PER_BATCH = 8
const SCREENSHOT_MIN_GAP_MS = 1000

export default defineBackground(() => {
  let queue: QueuedEvent[] = []
  let queueLoaded = loadQueue<QueuedEvent>().then((q) => {
    queue = q
  })
  let flushTimer: ReturnType<typeof setTimeout> | undefined
  let flushing: Promise<void> | null = null
  let backoffMs = 0
  let lastError: string | null = null
  let lastScreenshotAt = 0

  /** Serializes flow-state read-modify-write across concurrent messages. */
  let flowLock: Promise<unknown> = Promise.resolve()
  const withFlow = <T>(fn: (flow: FlowState | null) => Promise<T>): Promise<T> => {
    const next = flowLock.then(async () => fn(await getFlow()))
    flowLock = next.catch(() => {})
    return next
  }

  const pendingConnects = new Map<
    string,
    {
      pending: PendingConnect
      windowId?: number
      resolve: (r: Result<{ participantName: string }>) => void
    }
  >()

  /* ----------------------------- state ----------------------------- */

  async function publicState(): Promise<PublicState> {
    await queueLoaded
    const [link, flow, last, mic] = await Promise.all([
      getLink(),
      getFlow(),
      getLastFlow(),
      getMic(),
    ])
    return {
      version: browser.runtime.getManifest().version,
      serverUrl: link.serverUrl,
      linked: !!link.token,
      participant: link.participant,
      project: link.project,
      flow: flow
        ? {
            id: flow.id,
            startedAt: flow.startedAt,
            eventCount: flow.nextSeq,
            pending: queue.length,
          }
        : null,
      lastFlow: last
        ? {
            id: last.id,
            url: `${last.serverUrl}/flows/${last.id}`,
            eventCount: last.eventCount,
            endedAt: last.endedAt,
          }
        : null,
      lastError,
      mic: {
        status: micStatus(mic),
        label: mic.label,
        live: narration.live,
        clips: narration.clips,
        pending: narration.uploads.size,
        error: narration.error,
        hearing: hearing(),
      },
    }
  }

  async function setBadge(capturing: boolean) {
    await browser.action.setBadgeText({ text: capturing ? 'REC' : '' })
    if (capturing) await browser.action.setBadgeBackgroundColor({ color: '#ef4444' })
  }

  /** Returns false when the tab has no content script (chrome:// page, or not loaded yet). */
  async function pushStatus(tabId: number, status: TabPush): Promise<boolean> {
    return browser.tabs
      .sendMessage(tabId, status)
      .then(() => true)
      .catch(() => false)
  }

  /** Tabs opened before ModCap was installed have no content scripts yet: inject them. */
  async function ensureContentScripts(tabId: number) {
    try {
      await browser.scripting.executeScript({
        target: { tabId },
        files: ['/content-scripts/hooks.js'],
        world: 'MAIN',
      })
      await browser.scripting.executeScript({
        target: { tabId },
        files: ['/content-scripts/content.js'],
      })
    } catch {
      // Not injectable (chrome://, Web Store). Capture starts after the next navigation.
    }
  }

  /* ------------------------------ link ------------------------------ */

  async function link(
    serverUrlInput: string,
    code: string,
  ): Promise<Result<{ participantName: string }>> {
    const serverUrl = normalizeServerUrl(serverUrlInput)
    try {
      const res = await api.link(serverUrl, code.trim())
      await setLink({
        serverUrl,
        token: res.token,
        participant: res.participant,
        project: res.project,
      })
      lastError = null
      return { ok: true, participantName: res.participant.name }
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) }
    }
  }

  const STALE_LINK =
    "This browser's link to ModFactory is no longer valid (the server may have been reset). Enter a participant code to link again."

  /** Drop a link the server rejected, keeping the server address for relinking. */
  async function forgetLink() {
    const current = await getLink()
    await setLink({ ...current, token: null, participant: null, project: null })
    lastError = STALE_LINK
  }

  /** Popup opened: make sure the server still knows this link. */
  async function checkLink(): Promise<Result> {
    const link = await getLink()
    if (!link.token || (await getFlow())) return { ok: true }
    try {
      await api.me(link.serverUrl, link.token)
      return { ok: true }
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        await forgetLink()
        return { ok: false, error: STALE_LINK }
      }
      return { ok: true } // offline or server down: keep the link
    }
  }

  async function unlink(): Promise<Result> {
    if (await getFlow()) await stopFlow()
    const current = await getLink()
    await setLink({ ...current, token: null, participant: null, project: null })
    return { ok: true }
  }

  /* ---------------------------- narration --------------------------- */

  const narration = {
    live: false,
    clips: 0,
    error: null as string | null,
    uploads: new Set<Promise<void>>(),
    /** Latest recorder health reports (last ~6 s). */
    recent: [] as MicHealth[],
    loudest: 0,
    floor: 0,
    warnedNoAudio: false,
    starting: false,
  }

  /** A note on the flow's timeline about the voice recording, for the reader and for support. */
  const voiceNote = (label: string) =>
    enqueue(null, [{ type: 'marker', label: `Voice: ${label}`, ts: Date.now() }])

  function hearing(): PublicState['mic']['hearing'] {
    const last = narration.recent.at(-1)
    if (!narration.live || !last) return null
    if (last.frames === 0 || last.track !== 'live') return 'no-audio'
    return narration.recent.some((h) => h.peak >= HEARD_LEVEL) ? 'yes' : 'quiet'
  }

  async function onHealth(health: MicHealth) {
    narration.recent = [...narration.recent.slice(-2), health]
    narration.loudest = Math.max(narration.loudest, health.peak)
    narration.floor = health.floor
    if (!narration.warnedNoAudio && narration.recent.length >= 3 && hearing() === 'no-audio') {
      narration.warnedNoAudio = true
      await voiceNote(
        health.track === 'muted'
          ? 'the microphone is muted, so nothing is being recorded'
          : 'no audio is coming from the microphone',
      )
    }
  }

  async function ensureRecorder() {
    const contexts = await browser.runtime.getContexts({ contextTypes: ['OFFSCREEN_DOCUMENT'] })
    if (contexts.length) return
    await browser.offscreen.createDocument({
      url: browser.runtime.getURL('/offscreen.html'),
      reasons: ['USER_MEDIA'],
      justification: "Record the participant's narration while they capture a flow.",
    })
  }

  const toRecorder = <T>(msg: OffscreenRequest) => browser.runtime.sendMessage(msg) as Promise<T>

  /** Start recording narration for a flow. Never fails the flow: clicks are still captured. */
  async function startNarration(startedAt: number, fresh = true) {
    if (narration.starting) return
    narration.starting = true
    try {
      await startNarrationNow(startedAt, fresh)
    } finally {
      narration.starting = false
    }
  }

  async function startNarrationNow(startedAt: number, fresh: boolean) {
    if (fresh) {
      narration.clips = 0
      narration.loudest = 0
    }
    narration.error = null
    narration.live = false
    narration.recent = []
    narration.warnedNoAudio = false
    const mic = await getMic()
    const status = micStatus(mic)
    if (status === 'off') {
      await voiceNote('off (turned off in ModCap)')
      return
    }
    if (status !== 'ready') {
      narration.error =
        status === 'blocked'
          ? 'Microphone is blocked, so your voice is not being recorded. Open microphone setup to fix it.'
          : 'Microphone not set up, so your voice is not being recorded. Open microphone setup first.'
      await voiceNote(`not recorded (microphone ${status})`)
      return
    }
    try {
      await ensureRecorder()
      const res = await toRecorder<
        | { ok: true; label: string | null; usedDefault: boolean }
        | { ok: false; error: string; name: string; permission: PermissionState | 'unknown' }
      >({ target: 'offscreen', type: 'start', deviceId: mic.deviceId, flowStartedAt: startedAt })
      if (res.ok) {
        narration.live = true
        if (res.usedDefault) await updateMic({ deviceId: 'default', label: res.label })
        await voiceNote(
          `recording from ${res.label ?? 'the default microphone'}${res.usedDefault ? ' (chosen microphone not found)' : ''}`,
        )
        return
      }
      if (res.permission !== 'unknown') await updateMic({ permission: res.permission })
      narration.error =
        res.name === 'NotAllowedError'
          ? 'ModCap is not allowed to use the microphone. Open microphone setup to fix it.'
          : `Could not start the microphone: ${res.error}`
      await voiceNote(`not recorded (${res.name}: ${res.error})`)
    } catch (err) {
      narration.error = `Could not start the microphone: ${err instanceof Error ? err.message : err}`
      await voiceNote(`not recorded (${narration.error})`)
    }
  }

  // Mic fixed in the setup window while recording (or the device changed): start voice now.
  browser.storage.onChanged.addListener((changes, area) => {
    if (area !== 'local' || !changes.mic) return
    void getFlow().then(async (flow) => {
      if (!flow || narration.live || narration.starting) return
      const mic = await getMic()
      if (micStatus(mic) === 'ready') await startNarration(flow.startedAt, false)
    })
  })

  /** Stop recording and wait (up to a minute) for the last clips to be transcribed. */
  async function stopNarration() {
    if (narration.live) {
      narration.live = false
      try {
        const res = await toRecorder<{ ok: true; clips: Clip[] }>({
          target: 'offscreen',
          type: 'stop',
        })
        for (const clip of res.clips ?? []) uploadClip(clip)
      } catch {
        // Recorder already gone.
      }
      await browser.offscreen.closeDocument().catch(() => {})
    }
    const pending = [...narration.uploads]
    if (pending.length) await Promise.race([Promise.allSettled(pending), sleep(60_000)])
    if (narration.recent.length || narration.clips) {
      // Levels help tell "nobody talked" from "the mic was too quiet".
      await voiceNote(
        `${narration.clips} clip${narration.clips === 1 ? '' : 's'} transcribed (loudest ${narration.loudest.toFixed(3)}, background ${narration.floor.toFixed(3)})`,
      )
    }
    narration.recent = []
  }

  /** Send a clip to the server for transcription, then put it on the flow's timeline. */
  function uploadClip(clip: Clip) {
    const job = (async () => {
      const [flow, link] = await Promise.all([getFlow(), getLink()])
      if (!flow || !link.token) return
      for (let attempt = 0; attempt < 4; attempt++) {
        try {
          const res = await api.uploadAudio(link.serverUrl, link.token, flow.id, clip)
          const at = flow.startedAt
          await enqueue(null, [
            { type: 'audio', blobId: res.blobId, durationMs: clip.durationMs, ts: at + clip.t },
            ...res.segments.map((seg) => ({
              type: 'transcript' as const,
              text: seg.text,
              tEnd: seg.tEnd,
              ts: at + seg.t,
            })),
          ])
          narration.clips++
          if (res.transcription === 'off')
            narration.error =
              'Your voice is recorded, but this server has transcription turned off.'
          return
        } catch (err) {
          if (err instanceof ApiError && [400, 401, 404, 409].includes(err.status)) return
          await sleep(2000 * (attempt + 1))
        }
      }
      narration.error = 'Some narration could not be sent to ModFactory.'
    })()
    narration.uploads.add(job)
    void job.finally(() => narration.uploads.delete(job))
  }

  /* ------------------------------ flows ----------------------------- */

  async function startFlow(): Promise<Result> {
    const link = await getLink()
    if (!link.token) return { ok: false, error: 'Link ModCap to ModFactory first.' }
    if (await getFlow()) return { ok: false, error: 'A flow is already being captured.' }
    const [tab] = await browser.tabs.query({ active: true, currentWindow: true })
    if (!tab?.id) return { ok: false, error: 'No active tab to capture.' }

    const startedAt = Date.now()
    try {
      const { flowId } = await api.startFlow(link.serverUrl, link.token, {
        startUrl: tab.url,
        title: tab.title || undefined,
        startedAt: new Date(startedAt).toISOString(),
      })
      await queueLoaded
      queue = []
      await saveQueue(queue)
      await setFlow({ id: flowId, startedAt, nextSeq: 0, tabIds: [tab.id] })
      await setLastFlow(null)
      lastError = null
      await setBadge(true)
      await enqueue(tab.id, [
        { type: 'marker', label: 'Flow started', url: tab.url, ts: startedAt },
      ])
      // The injected content script asks for its status on load, so no push is needed after injecting.
      if (!(await pushStatus(tab.id, { type: 'captureStatus', capturing: true, startedAt })))
        await ensureContentScripts(tab.id)
      void screenshot(tab.id)
      await startNarration(startedAt)
      return { ok: true }
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        await forgetLink()
        return { ok: false, error: STALE_LINK }
      }
      return { ok: false, error: err instanceof Error ? err.message : String(err) }
    }
  }

  async function stopFlow(): Promise<Result> {
    if (!(await getFlow())) return { ok: true }
    const link = await getLink()
    const stoppedAt = Date.now()
    // The last words are usually the best ones: get them transcribed before closing the flow.
    await stopNarration()
    await enqueue(null, [{ type: 'marker', label: 'Flow stopped', ts: stoppedAt }])
    // Take the flow out of storage atomically, so no tab can add events after the stop marker.
    const flow = await withFlow(async (f) => {
      await setFlow(null)
      return f
    })
    if (!flow) return { ok: true }
    await setBadge(false)
    for (const tabId of flow.tabIds)
      await pushStatus(tabId, { type: 'captureStatus', capturing: false, startedAt: null })

    // Drain what's left, then tell the server we're done. The server refuses events after stop.
    const total = flow.nextSeq
    for (let attempt = 0; attempt < 5 && queue.some((e) => e.seq < total); attempt++) {
      await flush(flow, link, true)
      if (queue.length) await sleep(1000 * (attempt + 1))
    }
    if (queue.length) lastError = `${queue.length} events could not be sent and were dropped.`
    queue = []
    await saveQueue(queue)

    if (link.token) {
      try {
        await api.stopFlow(link.serverUrl, link.token, flow.id, {
          endedAt: new Date().toISOString(),
          totalEvents: total,
        })
        await setLastFlow({
          id: flow.id,
          serverUrl: link.serverUrl,
          eventCount: total,
          endedAt: Date.now(),
        })
      } catch (err) {
        lastError = err instanceof Error ? err.message : String(err)
        return { ok: false, error: lastError }
      }
    }
    return { ok: true }
  }

  /* ------------------------------ queue ----------------------------- */

  /**
   * Stamp events with seq and flow-relative t, queue them, and schedule a flush.
   * tabId null means the event comes from the extension itself (markers).
   */
  async function enqueue(tabId: number | null, events: TabEvent[]) {
    if (!events.length) return
    await queueLoaded
    await withFlow(async (flow) => {
      if (!flow) return
      if (tabId !== null && !flow.tabIds.includes(tabId)) return
      for (const { ts, ...ev } of events) {
        queue.push({
          ...ev,
          t: Math.max(0, Math.round(ts - flow.startedAt)),
          seq: flow.nextSeq++,
        } as QueuedEvent)
      }
      await setFlow(flow)
    })
    await saveQueue(queue)
    scheduleFlush(queue.length >= FLUSH_AT ? 0 : FLUSH_DELAY_MS)
  }

  function scheduleFlush(delay: number) {
    if (flushTimer) clearTimeout(flushTimer)
    flushTimer = setTimeout(() => void flushNow(), Math.max(delay, backoffMs))
  }

  async function flushNow() {
    const [flow, link] = await Promise.all([getFlow(), getLink()])
    await flush(flow, link, false)
  }

  /** Send queued events in contiguous batches. Safe to retry: the server dedupes on seq. */
  function flush(flow: FlowState | null, link: LinkState, force: boolean): Promise<void> {
    if (flushing) return flushing
    flushing = (async () => {
      const flowId = flow?.id
      if (!flowId || !link.token) return
      while (queue.length) {
        const batch = takeBatch()
        const first = batch[0]
        if (!first) break
        try {
          await api.appendEvents(link.serverUrl, link.token, flowId, {
            fromSeq: first.seq,
            events: batch.map(({ seq: _seq, ...ev }) => ev as CaptureEvent),
          })
          queue = queue.slice(batch.length)
          await saveQueue(queue)
          backoffMs = 0
          lastError = null
        } catch (err) {
          lastError = err instanceof Error ? err.message : String(err)
          if (
            err instanceof ApiError &&
            (err.status === 401 || err.status === 404 || err.status === 409)
          ) {
            // Not retryable: unlinked, flow gone, or flow already stopped.
            queue = []
            await saveQueue(queue)
            return
          }
          backoffMs = Math.min(backoffMs ? backoffMs * 2 : 1000, 30_000)
          if (!force) scheduleFlush(backoffMs)
          return
        }
      }
    })().finally(() => {
      flushing = null
    })
    return flushing
  }

  function takeBatch(): QueuedEvent[] {
    const batch: QueuedEvent[] = []
    let shots = 0
    for (const ev of queue) {
      if (batch.length >= MAX_BATCH) break
      if (ev.type === 'screenshot') {
        if (shots >= MAX_SCREENSHOTS_PER_BATCH && batch.length) break
        shots++
      }
      batch.push(ev)
    }
    return batch
  }

  /* --------------------------- screenshots -------------------------- */

  async function screenshot(tabId: number) {
    const now = Date.now()
    if (now - lastScreenshotAt < SCREENSHOT_MIN_GAP_MS) return
    lastScreenshotAt = now
    try {
      const tab = await browser.tabs.get(tabId)
      if (!tab.active || tab.windowId === undefined) return
      const dataUrl = await browser.tabs.captureVisibleTab(tab.windowId, {
        format: 'jpeg',
        quality: 60,
      })
      await enqueue(tabId, [{ type: 'screenshot', dataUrl, url: tab.url, ts: now }])
    } catch {
      // Tab not capturable (devtools, chrome://, minimized window). Skip quietly.
    }
  }

  /* ------------------------- connect (one-click) -------------------- */

  async function connectRequest(raw: unknown): Promise<Result<{ participantName: string }>> {
    const parsed = ConnectConfig.safeParse(raw)
    if (!parsed.success) return { ok: false, error: 'This page has an invalid ModFactory config.' }
    if (!parsed.data.code) return { ok: false, error: 'This link has no participant code.' }
    const link = await getLink()
    const requestId = crypto.randomUUID()
    const pending: PendingConnect = {
      config: parsed.data,
      alreadyLinked: link.token
        ? { serverUrl: link.serverUrl, participantName: link.participant?.name ?? null }
        : null,
    }
    return new Promise((resolve) => {
      const entry: { pending: PendingConnect; windowId?: number; resolve: typeof resolve } = {
        pending,
        resolve,
      }
      pendingConnects.set(requestId, entry)
      // Saving anything requires the user to confirm in a window the page can't touch.
      void browser.windows
        .create({
          url: browser.runtime.getURL(`/confirm.html?id=${requestId}`),
          type: 'popup',
          width: 420,
          height: 460,
          focused: true,
        })
        .then((win) => {
          entry.windowId = win?.id
        })
    })
  }

  async function connectDecision(requestId: string, accept: boolean): Promise<Result> {
    const entry = pendingConnects.get(requestId)
    if (!entry)
      return { ok: false, error: 'This request expired. Reload the connect page and try again.' }
    pendingConnects.delete(requestId)
    const { config } = entry.pending
    const result =
      accept && config.code
        ? await link(config.serverUrl, config.code)
        : { ok: false as const, error: 'Cancelled.' }
    entry.resolve(result)
    return result.ok ? { ok: true } : result
  }

  browser.windows.onRemoved.addListener((windowId) => {
    for (const [id, entry] of pendingConnects) {
      if (entry.windowId === windowId) {
        pendingConnects.delete(id)
        entry.resolve({ ok: false, error: 'Cancelled.' })
      }
    }
  })

  /* ---------------------------- tab tracking ------------------------ */

  // Follow popups and new tabs the captured app opens.
  browser.tabs.onCreated.addListener((tab) => {
    if (!tab.id || tab.openerTabId === undefined) return
    void withFlow(async (flow) => {
      if (!flow?.tabIds.includes(tab.openerTabId as number)) return
      flow.tabIds.push(tab.id as number)
      await setFlow(flow)
    })
  })

  // Re-arm after full page loads; the content script also asks on its own.
  browser.tabs.onUpdated.addListener((tabId, info) => {
    if (info.status !== 'complete') return
    void getFlow().then(async (flow) => {
      if (!flow?.tabIds.includes(tabId)) return
      await pushStatus(tabId, { type: 'captureStatus', capturing: true, startedAt: flow.startedAt })
      void screenshot(tabId)
    })
  })

  browser.tabs.onRemoved.addListener((tabId) => {
    void withFlow(async (flow) => {
      if (!flow?.tabIds.includes(tabId)) return
      flow.tabIds = flow.tabIds.filter((id) => id !== tabId)
      await setFlow(flow)
    })
  })

  /* ----------------------------- messages --------------------------- */

  async function handle(msg: BgRequest, sender: { tab?: { id?: number } }): Promise<unknown> {
    const tabId = sender.tab?.id
    switch (msg.type) {
      case 'getState':
        return publicState()
      case 'link':
        return link(msg.serverUrl, msg.code)
      case 'unlink':
        return unlink()
      case 'checkLink':
        return checkLink()
      case 'dismissLastFlow':
        await setLastFlow(null)
        return { ok: true }
      case 'startFlow':
        return startFlow()
      case 'stopFlow':
        return stopFlow()
      case 'captureStatus': {
        const flow = await getFlow()
        const capturing = !!flow && tabId !== undefined && flow.tabIds.includes(tabId)
        return { capturing, startedAt: capturing ? flow.startedAt : null } satisfies CaptureStatus
      }
      case 'capture': {
        if (tabId === undefined) return { ok: false }
        await enqueue(tabId, msg.events)
        if (msg.events.some((e) => e.type === 'click' || e.type === 'navigation'))
          void screenshot(tabId)
        return { ok: true }
      }
      case 'connectRequest':
        return connectRequest(msg.config)
      case 'getConnectRequest': {
        const entry = pendingConnects.get(msg.requestId)
        return entry
          ? { ok: true, ...entry.pending }
          : { ok: false, error: 'This request expired.' }
      }
      case 'connectDecision':
        return connectDecision(msg.requestId, msg.accept)
      case 'audioClip':
        uploadClip(msg.clip)
        return { ok: true }
      case 'micHealth':
        await onHealth(msg.health)
        return { ok: true }
      case 'micPermission':
        if (msg.state !== 'unknown') await updateMic({ permission: msg.state })
        return { ok: true }
      case 'openMicSetup':
        await openMicSetup()
        return { ok: true }
    }
  }

  browser.runtime.onMessage.addListener((msg, sender, sendResponse) => {
    if ((msg as { target?: string })?.target === 'offscreen') return
    handle(msg as BgRequest, sender).then(sendResponse, (err) =>
      sendResponse({ ok: false, error: err instanceof Error ? err.message : String(err) }),
    )
    return true
  })

  // Content scripts only load into tabs opened after install. Inject them into the tabs
  // already open, so a ModFactory setup page detects ModCap without a reload.
  browser.runtime.onInstalled.addListener(async () => {
    const tabs = await browser.tabs.query({ url: ['http://*/*', 'https://*/*'] })
    await Promise.all(tabs.map((t) => (t.id ? ensureContentScripts(t.id) : undefined)))
  })

  // Service worker woke up mid-flow: restore badge and send anything left over.
  void getFlow().then(async (flow) => {
    await setBadge(!!flow)
    if (flow) {
      const recorders = await browser.runtime.getContexts({ contextTypes: ['OFFSCREEN_DOCUMENT'] })
      narration.live = recorders.length > 0
    }
    await queueLoaded
    if (flow && queue.length) scheduleFlush(0)
  })
  queueLoaded = queueLoaded.catch(() => {})
})

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
