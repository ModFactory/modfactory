import { type CaptureEvent, ConnectConfig, type ExtFlow, type ExtRequest } from '@modfactory/shared'
import { ApiError, api, normalizeServerUrl } from '@/lib/api'
import type {
  BgRequest,
  CaptureStatus,
  CaptureTarget,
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
  type CaptureState,
  getCapture,
  getLastCapture,
  getLink,
  getSeenRequests,
  type LinkState,
  loadQueue,
  saveQueue,
  setCapture,
  setLastCapture,
  setLink,
  setSeenRequests,
} from '@/lib/storage'

type QueuedEvent = CaptureEvent & { seq: number }

const FLUSH_DELAY_MS = 2000
const FLUSH_AT = 100
const MAX_BATCH = 100
const MAX_SCREENSHOTS_PER_BATCH = 8
const SCREENSHOT_MIN_GAP_MS = 1000
/** How often to check the server for new capture requests. */
const POLL_ALARM = 'requests'
const POLL_MINUTES = 1
/** Open requests and the project's flows, as of the last check. chrome.storage.session. */
const INBOX_KEY = 'inbox'
interface Inbox {
  requests: ExtRequest[]
  /** Null: the server is from before flows. */
  flows: ExtFlow[] | null
}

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

  /** Serializes capture-state read-modify-write across concurrent messages. */
  let captureLock: Promise<unknown> = Promise.resolve()
  const withCapture = <T>(fn: (capture: CaptureState | null) => Promise<T>): Promise<T> => {
    const next = captureLock.then(async () => fn(await getCapture()))
    captureLock = next.catch(() => {})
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
    await Promise.all([queueLoaded, inboxLoaded])
    const [link, capture, last, mic] = await Promise.all([
      getLink(),
      getCapture(),
      getLastCapture(),
      getMic(),
    ])
    return {
      version: browser.runtime.getManifest().version,
      serverUrl: link.serverUrl,
      linked: !!link.token,
      participant: link.participant,
      project: link.project,
      capture: capture
        ? {
            id: capture.id,
            startedAt: capture.startedAt,
            eventCount: capture.nextSeq,
            pending: queue.length,
            flowName: capture.flow?.name || null,
          }
        : null,
      lastCapture: last
        ? {
            id: last.id,
            url: `${last.serverUrl}/${last.legacy ? 'flows' : 'captures'}/${last.id}`,
            eventCount: last.eventCount,
            endedAt: last.endedAt,
            flowName: last.flowName || null,
          }
        : null,
      requests: link.token ? inbox.requests : [],
      flows: link.token ? inbox.flows : [],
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

  /** REC while recording; otherwise how many captures the participant has been asked for. */
  async function updateBadge() {
    await inboxLoaded
    const [capture, link] = await Promise.all([getCapture(), getLink()])
    const open = link.token ? inbox.requests.length : 0
    const text = capture ? 'REC' : open ? String(open) : ''
    await browser.action.setBadgeText({ text })
    if (text) await browser.action.setBadgeBackgroundColor({ color: '#ef4444' })
    await browser.action.setTitle({
      title: capture
        ? 'ModCap: recording'
        : open
          ? `ModCap: ${open} capture request${open === 1 ? '' : 's'}`
          : 'ModCap',
    })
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
      void refreshInbox()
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
    if (!link.token || (await getCapture())) return { ok: true }
    try {
      await api.me(link.serverUrl, link.token)
      await refreshInbox({ prompt: false })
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
    if (await getCapture()) await stopCapture()
    const current = await getLink()
    await setLink({ ...current, token: null, participant: null, project: null })
    await updateBadge()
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

  /** A note on the capture's timeline about the voice recording, for the reader and for support. */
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

  /** Start recording narration for a capture. Never fails the capture: clicks are still captured. */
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
      >({ target: 'offscreen', type: 'start', deviceId: mic.deviceId, captureStartedAt: startedAt })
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
    void getCapture().then(async (capture) => {
      if (!capture || narration.live || narration.starting) return
      const mic = await getMic()
      if (micStatus(mic) === 'ready') await startNarration(capture.startedAt, false)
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

  /** Send a clip to the server for transcription, then put it on the capture's timeline. */
  function uploadClip(clip: Clip) {
    const job = (async () => {
      const [capture, link] = await Promise.all([getCapture(), getLink()])
      if (!capture || !link.token) return
      for (let attempt = 0; attempt < 4; attempt++) {
        try {
          const res = await api.uploadAudio(link.serverUrl, link.token, capture, clip)
          const at = capture.startedAt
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

  /** The tab to record: the active tab of the browser window used last (not a ModCap window). */
  async function activeTab() {
    const win = await browser.windows.getLastFocused({ windowTypes: ['normal'] }).catch(() => null)
    if (win?.id === undefined) return undefined
    const [tab] = await browser.tabs.query({ active: true, windowId: win.id })
    return tab
  }

  async function startCapture(target: CaptureTarget): Promise<Result> {
    const link = await getLink()
    if (!link.token) return { ok: false, error: 'Link ModCap to ModFactory first.' }
    if (await getCapture()) return { ok: false, error: 'ModCap is already recording.' }
    const tab = await activeTab()
    if (!tab?.id) return { ok: false, error: 'No active tab to record.' }

    const startedAt = Date.now()
    try {
      const { captureId, flow, legacy } = await api.startCapture(
        link.serverUrl,
        link.token,
        { ...target, startUrl: tab.url, startedAt: new Date(startedAt).toISOString() },
        tab.title || undefined,
      )
      await queueLoaded
      queue = []
      await saveQueue(queue)
      await setCapture({
        id: captureId,
        startedAt,
        nextSeq: 0,
        tabIds: [tab.id],
        ...(legacy ? { legacy } : { flow }),
      })
      await setLastCapture(null)
      lastError = null
      await updateBadge()
      await enqueue(tab.id, [
        { type: 'marker', label: 'Capture started', url: tab.url, ts: startedAt },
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
      // A request that was cancelled, or a flow that was deleted: show what's current.
      if (err instanceof ApiError && (err.status === 404 || err.status === 409)) void refreshInbox()
      return { ok: false, error: err instanceof Error ? err.message : String(err) }
    }
  }

  async function stopCapture(): Promise<Result> {
    if (!(await getCapture())) return { ok: true }
    const link = await getLink()
    const stoppedAt = Date.now()
    // The last words are usually the best ones: get them transcribed before closing the capture.
    await stopNarration()
    await enqueue(null, [{ type: 'marker', label: 'Capture stopped', ts: stoppedAt }])
    // Take the capture out of storage atomically, so no tab can add events after the stop marker.
    const capture = await withCapture(async (f) => {
      await setCapture(null)
      return f
    })
    if (!capture) return { ok: true }
    await updateBadge()
    for (const tabId of capture.tabIds)
      await pushStatus(tabId, { type: 'captureStatus', capturing: false, startedAt: null })

    // Drain what's left, then tell the server we're done. The server refuses events after stop.
    const total = capture.nextSeq
    for (let attempt = 0; attempt < 5 && queue.some((e) => e.seq < total); attempt++) {
      await flush(capture, link, true)
      if (queue.length) await sleep(1000 * (attempt + 1))
    }
    if (queue.length) lastError = `${queue.length} events could not be sent and were dropped.`
    queue = []
    await saveQueue(queue)

    if (link.token) {
      try {
        await api.stopCapture(link.serverUrl, link.token, capture, {
          endedAt: new Date().toISOString(),
          totalEvents: total,
        })
        await setLastCapture({
          id: capture.id,
          serverUrl: link.serverUrl,
          eventCount: total,
          endedAt: Date.now(),
          flowName: capture.flow?.name,
          legacy: capture.legacy,
        })
        // Its request (if any) is captured now.
        void refreshInbox()
      } catch (err) {
        lastError = err instanceof Error ? err.message : String(err)
        return { ok: false, error: lastError }
      }
    }
    return { ok: true }
  }

  /* ------------------------- capture requests ----------------------- */

  let inbox: Inbox = { requests: [], flows: [] }
  const inboxLoaded = browser.storage.session
    .get(INBOX_KEY)
    .then(({ [INBOX_KEY]: saved }) => {
      if (saved) inbox = saved as Inbox
    })
    .catch(() => {})
  let refreshing: Promise<void> | null = null

  /**
   * Fetch open requests and the project's flows; update the badge; prompt for new requests.
   * `prompt: false` when the popup asked: it lists them itself.
   */
  function refreshInbox({ prompt = true } = {}): Promise<void> {
    if (refreshing) return refreshing
    refreshing = (async () => {
      await inboxLoaded
      const link = await getLink()
      if (!link.token) return
      try {
        const [r, f] = await Promise.all([
          api.requests(link.serverUrl, link.token),
          api.flows(link.serverUrl, link.token),
        ])
        inbox = { requests: r.requests, flows: f.flows }
      } catch (err) {
        if (!(err instanceof ApiError)) return
        if (err.routeMissing) inbox = { requests: [], flows: null }
        else if (err.status === 401) {
          if (!(await getCapture())) await forgetLink()
          inbox = { requests: [], flows: [] }
        } else return // Offline or server down: keep what we had.
      }
      await browser.storage.session.set({ [INBOX_KEY]: inbox })
      await updateBadge()
      await promptForNewRequests(prompt)
    })().finally(() => {
      refreshing = null
    })
    return refreshing
  }

  /**
   * Open the request window once for each new request. Not while recording: the participant
   * sees it when they stop, from the badge. With `open` false, only mark them seen.
   */
  async function promptForNewRequests(open: boolean) {
    if (await getCapture()) return
    const seen = new Set(await getSeenRequests())
    const fresh = inbox.requests.filter((r) => r.status === 'pending' && !seen.has(r.id))
    for (const r of fresh) seen.add(r.id)
    await setSeenRequests(inbox.requests.map((r) => r.id).filter((id) => seen.has(id)))
    if (!fresh.length || !open) return

    const url = browser.runtime.getURL('/request.html')
    const [already] = await browser.runtime.getContexts({
      contextTypes: ['TAB'],
      documentUrls: [url],
    })
    if (already?.windowId !== undefined && already.windowId >= 0) {
      // It shows every open request, so the new one is there too.
      await browser.windows.update(already.windowId, { focused: true }).catch(() => {})
      return
    }
    await browser.windows.create({ url, type: 'popup', width: 420, height: 560, focused: true })
  }

  async function declineRequest(requestId: string): Promise<Result> {
    const link = await getLink()
    if (!link.token) return { ok: false, error: 'Link ModCap to ModFactory first.' }
    try {
      await api.declineRequest(link.serverUrl, link.token, requestId)
    } catch (err) {
      // Already cancelled by the admin, or answered: either way it's no longer open.
      if (!(err instanceof ApiError && (err.status === 404 || err.status === 409)))
        return { ok: false, error: err instanceof Error ? err.message : String(err) }
    }
    inbox = { ...inbox, requests: inbox.requests.filter((r) => r.id !== requestId) }
    await browser.storage.session.set({ [INBOX_KEY]: inbox })
    await updateBadge()
    void refreshInbox()
    return { ok: true }
  }

  void browser.alarms.get(POLL_ALARM).then((alarm) => {
    if (!alarm) void browser.alarms.create(POLL_ALARM, { periodInMinutes: POLL_MINUTES })
  })
  browser.alarms.onAlarm.addListener((alarm) => {
    if (alarm.name === POLL_ALARM) void refreshInbox()
  })

  /* ------------------------------ queue ----------------------------- */

  /**
   * Stamp events with seq and capture-relative t, queue them, and schedule a flush.
   * tabId null means the event comes from the extension itself (markers).
   */
  async function enqueue(tabId: number | null, events: TabEvent[]) {
    if (!events.length) return
    await queueLoaded
    await withCapture(async (capture) => {
      if (!capture) return
      if (tabId !== null && !capture.tabIds.includes(tabId)) return
      for (const { ts, ...ev } of events) {
        queue.push({
          ...ev,
          t: Math.max(0, Math.round(ts - capture.startedAt)),
          seq: capture.nextSeq++,
        } as QueuedEvent)
      }
      await setCapture(capture)
    })
    await saveQueue(queue)
    scheduleFlush(queue.length >= FLUSH_AT ? 0 : FLUSH_DELAY_MS)
  }

  function scheduleFlush(delay: number) {
    if (flushTimer) clearTimeout(flushTimer)
    flushTimer = setTimeout(() => void flushNow(), Math.max(delay, backoffMs))
  }

  async function flushNow() {
    const [capture, link] = await Promise.all([getCapture(), getLink()])
    await flush(capture, link, false)
  }

  /** Send queued events in contiguous batches. Safe to retry: the server dedupes on seq. */
  function flush(capture: CaptureState | null, link: LinkState, force: boolean): Promise<void> {
    if (flushing) return flushing
    flushing = (async () => {
      if (!capture || !link.token) return
      while (queue.length) {
        const batch = takeBatch()
        const first = batch[0]
        if (!first) break
        try {
          await api.appendEvents(link.serverUrl, link.token, capture, {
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
            // Not retryable: unlinked, capture gone, or capture already stopped.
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
    void withCapture(async (capture) => {
      if (!capture?.tabIds.includes(tab.openerTabId as number)) return
      capture.tabIds.push(tab.id as number)
      await setCapture(capture)
    })
  })

  // Re-arm after full page loads; the content script also asks on its own.
  browser.tabs.onUpdated.addListener((tabId, info) => {
    if (info.status !== 'complete') return
    void getCapture().then(async (capture) => {
      if (!capture?.tabIds.includes(tabId)) return
      await pushStatus(tabId, {
        type: 'captureStatus',
        capturing: true,
        startedAt: capture.startedAt,
      })
      void screenshot(tabId)
    })
  })

  browser.tabs.onRemoved.addListener((tabId) => {
    void withCapture(async (capture) => {
      if (!capture?.tabIds.includes(tabId)) return
      capture.tabIds = capture.tabIds.filter((id) => id !== tabId)
      await setCapture(capture)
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
      case 'dismissLastCapture':
        await setLastCapture(null)
        return { ok: true }
      case 'startCapture':
        return startCapture(msg.target)
      case 'declineRequest':
        return declineRequest(msg.requestId)
      case 'stopCapture':
        return stopCapture()
      case 'captureStatus': {
        const capture = await getCapture()
        const capturing = !!capture && tabId !== undefined && capture.tabIds.includes(tabId)
        return {
          capturing,
          startedAt: capturing ? capture.startedAt : null,
        } satisfies CaptureStatus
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

  // Service worker woke up mid-capture: restore badge and send anything left over.
  void getCapture().then(async (capture) => {
    await updateBadge()
    if (capture) {
      const recorders = await browser.runtime.getContexts({ contextTypes: ['OFFSCREEN_DOCUMENT'] })
      narration.live = recorders.length > 0
    }
    await queueLoaded
    if (capture && queue.length) scheduleFlush(0)
    // Check for requests now, not only at the next alarm.
    void refreshInbox()
  })
  queueLoaded = queueLoaded.catch(() => {})
})

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
