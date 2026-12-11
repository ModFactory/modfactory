import { type CaptureEvent, ConnectConfig, type ExtFlow, type ExtRequest } from '@modfactory/shared'
import { ApiError, api, normalizeServerUrl } from '@/lib/api'
import {
  dataUrlToBlob,
  getLocalCapture,
  type LocalEvent,
  putCapture,
  putEvents,
  unsavedCaptures,
} from '@/lib/localStore'
import type {
  BgRequest,
  CaptureStatus,
  CaptureTarget,
  MicHealth,
  Narration,
  OffscreenRequest,
  PendingConnect,
  PublicState,
  Result,
  TabEvent,
  TabPush,
} from '@/lib/messages'
import { getMic, HEARD_LEVEL, micStatus, openMicSetup, updateMic } from '@/lib/mic'
import {
  type CaptureState,
  getCapture,
  getDestination,
  getLastCapture,
  getLinkByKey,
  getLinks,
  getSeenRequests,
  getStandalone,
  LOCAL,
  linkKey,
  linkOf,
  loadQueue,
  type ProjectLink,
  saveQueue,
  setCapture,
  setDestination,
  setLastCapture,
  setLinks,
  setSeenRequests,
  setStandalone,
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
/**
 * Each linked project's open requests and flows, as of the last check, by link key.
 * chrome.storage.session.
 */
const INBOX_KEY = 'inboxes'
interface Inbox {
  requests: ExtRequest[]
  /** Null: the server is from before flows. */
  flows: ExtFlow[] | null
}
type Inboxes = Record<string, Inbox>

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
    const [links, capture, last, mic, destination, standalone, unsaved] = await Promise.all([
      getLinks(),
      getCapture(),
      getLastCapture(),
      getMic(),
      getDestination(),
      getStandalone(),
      unsavedCaptures().catch(() => []),
    ])
    const captureLink = capture && !capture.local ? await linkOf(capture) : null
    return {
      version: browser.runtime.getManifest().version,
      linked: links.length > 0,
      links: links.map((l) => ({
        key: linkKey(l),
        serverUrl: l.serverUrl,
        project: l.project,
        participant: l.participant,
      })),
      destination,
      standalone,
      capture: capture
        ? {
            id: capture.id,
            startedAt: capture.startedAt,
            eventCount: capture.nextSeq,
            pending: queue.length,
            flowName: (capture.local ? capture.name : capture.flow?.name) || null,
            local: !!capture.local,
            projectName: captureLink?.project.name ?? null,
          }
        : null,
      lastCapture: last
        ? {
            id: last.id,
            url: last.local
              ? null
              : `${last.serverUrl}/${last.legacy ? 'flows' : 'captures'}/${last.id}`,
            eventCount: last.eventCount,
            endedAt: last.endedAt,
            flowName: last.flowName || null,
            local: !!last.local,
            saved: !!last.local && !unsaved.some((u) => u.id === last.id),
            projectName: last.projectName ?? null,
          }
        : null,
      unsaved: unsaved.map((u) => ({
        id: u.id,
        name: u.name,
        startedAt: u.startedAt,
        eventCount: u.eventCount,
      })),
      requests: links.flatMap((l) =>
        (inboxes[linkKey(l)]?.requests ?? []).map((r) => ({
          ...r,
          linkKey: linkKey(l),
          projectName: l.project.name,
        })),
      ),
      flows: destination === LOCAL ? [] : (inboxes[destination]?.flows ?? []),
      lastError,
      mic: {
        status: micStatus(mic),
        label: mic.label,
        live: narration.live,
        clips: narration.clips,
        pending: narration.recent.at(-1)?.transcribing ?? 0,
        error: narration.error,
        hearing: hearing(),
      },
    }
  }

  /** REC while recording; otherwise how many captures the participant has been asked for. */
  async function updateBadge() {
    await inboxLoaded
    const [capture, links] = await Promise.all([getCapture(), getLinks()])
    const open = links.reduce((n, l) => n + (inboxes[linkKey(l)]?.requests.length ?? 0), 0)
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

  /**
   * Link to a project from an invite. Adds it to the projects ModCap knows; a new link to a
   * project already linked replaces that one. The new project becomes where captures go.
   */
  async function link(
    serverUrlInput: string,
    code: string,
  ): Promise<Result<{ participantName: string }>> {
    const serverUrl = normalizeServerUrl(serverUrlInput)
    try {
      const res = await api.link(serverUrl, code.trim())
      const fresh: ProjectLink = {
        serverUrl,
        token: res.token,
        participant: res.participant,
        project: res.project,
      }
      const kept = (await getLinks()).filter(
        (l) =>
          l.serverUrl !== serverUrl ||
          (l.project.id !== res.project.id && l.participant.id !== res.participant.id),
      )
      await setLinks([...kept, fresh])
      await setDestination(linkKey(fresh))
      lastError = null
      void refreshInbox()
      return { ok: true, participantName: res.participant.name }
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) }
    }
  }

  const staleLink = (project: string) =>
    `ModCap's link to ${project} is no longer valid (your access may have been reset). Open a new invite link from your ModFactory admin.`

  /** Drop a link the server rejected. */
  async function forgetLink(key: string) {
    const links = await getLinks()
    const gone = links.find((l) => linkKey(l) === key)
    if (!gone) return
    await setLinks(links.filter((l) => l !== gone))
    delete inboxes[key]
    await browser.storage.session.set({ [INBOX_KEY]: inboxes })
    lastError = staleLink(gone.project.name)
  }

  /** Popup opened: make sure each server still knows its link, then fetch requests and flows. */
  async function checkLink(): Promise<Result> {
    if (await getCapture()) return { ok: true }
    let error: string | null = null
    for (const l of await getLinks()) {
      try {
        await api.me(l.serverUrl, l.token)
      } catch (err) {
        if (err instanceof ApiError && err.status === 401) {
          await forgetLink(linkKey(l))
          error = staleLink(l.project.name)
        }
        // Offline or server down: keep the link.
      }
    }
    await refreshInbox({ prompt: false })
    return error ? { ok: false, error } : { ok: true }
  }

  /** Remove one project. Stops the capture first if it is going there. */
  async function unlink(key: string): Promise<Result> {
    const capture = await getCapture()
    const going = capture && !capture.local ? await linkOf(capture) : null
    if (going && linkKey(going) === key) await stopCapture()
    await setLinks((await getLinks()).filter((l) => linkKey(l) !== key))
    delete inboxes[key]
    await browser.storage.session.set({ [INBOX_KEY]: inboxes })
    await updateBadge()
    return { ok: true }
  }

  /* ---------------------------- narration --------------------------- */

  const narration = {
    live: false,
    /** Clips written out so far, from the recorder's health reports. */
    clips: 0,
    error: null as string | null,
    /** Lines from the recorder not yet on the timeline: Stop waits for them. */
    adding: new Set<Promise<void>>(),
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
    narration.clips = Math.max(narration.clips, health.transcribed)
    if (health.failure)
      narration.error = `ModCap couldn't write out what you said: ${health.failure}`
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

  /** Stop listening; the recorder writes out the last clips (up to a minute) and returns them. */
  async function stopNarration() {
    if (narration.live) {
      narration.live = false
      try {
        const res = await toRecorder<{
          ok: true
          lines: Narration[]
          transcribed: number
          failure: string | null
        }>({ target: 'offscreen', type: 'stop' })
        narration.clips = Math.max(narration.clips, res.transcribed ?? 0)
        if (res.lines?.length) await addNarration(res.lines)
        if (res.failure) await voiceNote(`could not write out speech (${res.failure})`)
      } catch {
        // Recorder already gone.
      }
      await browser.offscreen.closeDocument().catch(() => {})
    }
    // Lines that arrived as messages just before Stop.
    if (narration.adding.size) await Promise.allSettled([...narration.adding])
    if (narration.recent.length || narration.clips) {
      // Levels help tell "nobody talked" from "the mic was too quiet".
      await voiceNote(
        `${narration.clips} clip${narration.clips === 1 ? '' : 's'} written out (loudest ${narration.loudest.toFixed(3)}, background ${narration.floor.toFixed(3)})`,
      )
    }
    narration.recent = []
  }

  /** What the participant said, written out by the recorder, onto the capture's timeline. */
  function addNarration(lines: Narration[]) {
    const job = (async () => {
      const capture = await getCapture()
      if (!capture) return
      await enqueue(
        null,
        lines.map((l) => ({
          type: 'transcript' as const,
          text: l.text,
          tEnd: l.tEnd,
          ts: capture.startedAt + l.t,
        })),
      )
    })()
    narration.adding.add(job)
    void job.finally(() => narration.adding.delete(job))
    return job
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
    if (await getCapture()) return { ok: false, error: 'ModCap is already recording.' }
    const tab = await activeTab()
    if (!tab?.id) return { ok: false, error: 'No active tab to record.' }
    const startedAt = Date.now()

    if ('local' in target) {
      const id = `loc_${crypto.randomUUID().replaceAll('-', '').slice(0, 16)}`
      const name = target.name?.trim() || null
      await putCapture({
        id,
        name,
        startedAt,
        endedAt: null,
        startUrl: tab.url ?? null,
        startTitle: tab.title ?? null,
        eventCount: 0,
        modcapVersion: browser.runtime.getManifest().version,
      })
      await begin(tab.id, tab.url, startedAt, {
        id,
        startedAt,
        nextSeq: 0,
        tabIds: [tab.id],
        local: true,
        ...(name ? { name } : {}),
      })
      return { ok: true }
    }

    const { linkKey: key, ...rest } = target
    const link = await getLinkByKey(key)
    if (!link)
      return { ok: false, error: 'ModCap is no longer linked to that project. Pick another one.' }
    try {
      const { captureId, flow, legacy } = await api.startCapture(
        link.serverUrl,
        link.token,
        { ...rest, startUrl: tab.url, startedAt: new Date(startedAt).toISOString() },
        tab.title || undefined,
      )
      await begin(tab.id, tab.url, startedAt, {
        id: captureId,
        startedAt,
        nextSeq: 0,
        tabIds: [tab.id],
        linkKey: key,
        ...(legacy ? { legacy } : { flow }),
      })
      return { ok: true }
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        await forgetLink(key)
        return { ok: false, error: staleLink(link.project.name) }
      }
      // A request that was cancelled, or a flow that was deleted: show what's current.
      if (err instanceof ApiError && (err.status === 404 || err.status === 409)) void refreshInbox()
      return { ok: false, error: err instanceof Error ? err.message : String(err) }
    }
  }

  /** The capture exists (on the server, or here): start recording the tab. */
  async function begin(
    tabId: number,
    url: string | undefined,
    startedAt: number,
    capture: CaptureState,
  ) {
    await queueLoaded
    queue = []
    await saveQueue(queue)
    await setCapture(capture)
    await setLastCapture(null)
    lastError = null
    await updateBadge()
    await enqueue(tabId, [{ type: 'marker', label: 'Capture started', url, ts: startedAt }])
    // The injected content script asks for its status on load, so no push is needed after injecting.
    if (!(await pushStatus(tabId, { type: 'captureStatus', capturing: true, startedAt })))
      await ensureContentScripts(tabId)
    void screenshot(tabId)
    await startNarration(startedAt)
  }

  async function stopCapture(): Promise<Result> {
    if (!(await getCapture())) return { ok: true }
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
      await flush(capture, true)
      if (queue.length) await sleep(1000 * (attempt + 1))
    }
    if (queue.length)
      lastError = `${queue.length} events could not be ${capture.local ? 'saved' : 'sent'} and were dropped.`
    queue = []
    await saveQueue(queue)

    if (capture.local) {
      const saved = await getLocalCapture(capture.id)
      if (saved) await putCapture({ ...saved, endedAt: Date.now(), eventCount: total })
      await setLastCapture({
        id: capture.id,
        serverUrl: '',
        local: true,
        eventCount: total,
        endedAt: Date.now(),
        flowName: capture.name,
      })
      // Writing files needs a click in a page of ours: the Save page asks where.
      await openSave(capture.id)
      return { ok: true }
    }

    const link = await linkOf(capture)
    if (link) {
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
          projectName: link.project.name,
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

  /** The Save page for a local capture: one tab, reused. */
  async function openSave(captureId: string) {
    const url = browser.runtime.getURL(`/save.html?id=${encodeURIComponent(captureId)}`)
    const [open] = await browser.tabs.query({ url: browser.runtime.getURL('/save.html*') })
    if (open?.id !== undefined) {
      await browser.tabs.update(open.id, { url, active: true })
      if (open.windowId !== undefined)
        await browser.windows.update(open.windowId, { focused: true }).catch(() => {})
      return
    }
    await browser.tabs.create({ url })
  }

  /* ------------------------- capture requests ----------------------- */

  let inboxes: Inboxes = {}
  const inboxLoaded = browser.storage.session
    .get(INBOX_KEY)
    .then(({ [INBOX_KEY]: saved }) => {
      if (saved && typeof saved === 'object') inboxes = saved as Inboxes
    })
    .catch(() => {})
  let refreshing: Promise<void> | null = null

  /**
   * Fetch every linked project's open requests and flows; update the badge; prompt for new
   * requests. `prompt: false` when the popup asked: it lists them itself.
   */
  function refreshInbox({ prompt = true } = {}): Promise<void> {
    if (refreshing) return refreshing
    refreshing = (async () => {
      await inboxLoaded
      const links = await getLinks()
      const next: Inboxes = {}
      await Promise.all(
        links.map(async (l) => {
          const key = linkKey(l)
          try {
            const [r, f] = await Promise.all([
              api.requests(l.serverUrl, l.token),
              api.flows(l.serverUrl, l.token),
            ])
            next[key] = { requests: r.requests, flows: f.flows }
          } catch (err) {
            if (err instanceof ApiError && err.routeMissing)
              next[key] = { requests: [], flows: null }
            else if (err instanceof ApiError && err.status === 401) {
              const capture = await getCapture()
              if (capture?.linkKey !== key) await forgetLink(key)
            } else {
              // Offline or server down: keep what we had.
              const had = inboxes[key]
              if (had) next[key] = had
            }
          }
        }),
      )
      inboxes = next
      await browser.storage.session.set({ [INBOX_KEY]: inboxes })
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
    const all = Object.values(inboxes).flatMap((i) => i.requests)
    const fresh = all.filter((r) => r.status === 'pending' && !seen.has(r.id))
    for (const r of fresh) seen.add(r.id)
    await setSeenRequests(all.map((r) => r.id).filter((id) => seen.has(id)))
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

  async function declineRequest(key: string, requestId: string): Promise<Result> {
    const link = await getLinkByKey(key)
    if (!link) return { ok: false, error: 'ModCap is no longer linked to that project.' }
    try {
      await api.declineRequest(link.serverUrl, link.token, requestId)
    } catch (err) {
      // Already cancelled by the admin, or answered: either way it's no longer open.
      if (!(err instanceof ApiError && (err.status === 404 || err.status === 409)))
        return { ok: false, error: err instanceof Error ? err.message : String(err) }
    }
    const had = inboxes[key]
    if (had) inboxes[key] = { ...had, requests: had.requests.filter((r) => r.id !== requestId) }
    await browser.storage.session.set({ [INBOX_KEY]: inboxes })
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
    await flush(await getCapture(), false)
  }

  /**
   * Send queued events in contiguous batches: to the server (safe to retry, it dedupes on
   * seq), or for a local capture into IndexedDB, screenshots as files.
   */
  function flush(capture: CaptureState | null, force: boolean): Promise<void> {
    if (flushing) return flushing
    flushing = (async () => {
      if (!capture) return
      const link = capture.local ? null : await linkOf(capture)
      if (!capture.local && !link) return
      while (queue.length) {
        const batch = takeBatch()
        const first = batch[0]
        if (!first) break
        try {
          if (link)
            await api.appendEvents(link.serverUrl, link.token, capture, {
              fromSeq: first.seq,
              events: batch.map(({ seq: _seq, ...ev }) => ev as CaptureEvent),
            })
          else await storeLocally(capture.id, batch)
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

  /** A batch of a local capture's events into IndexedDB, each screenshot as its own file. */
  async function storeLocally(captureId: string, batch: QueuedEvent[]) {
    const files: { path: string; data: Blob }[] = []
    const events = batch.map(({ seq, ...ev }) => {
      if (ev.type !== 'screenshot') return { seq, event: ev as LocalEvent }
      const { dataUrl, blobId: _blobId, ...rest } = ev
      if (!dataUrl) return { seq, event: rest as LocalEvent }
      const data = dataUrlToBlob(dataUrl)
      const file = `screenshots/${String(seq).padStart(4, '0')}.${data.type === 'image/png' ? 'png' : 'jpg'}`
      files.push({ path: file, data })
      return { seq, event: { ...rest, file } as LocalEvent }
    })
    await putEvents(captureId, events, files)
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
      // Saved on this computer: full-quality PNG files. To a server: smaller JPEGs.
      const local = (await getCapture())?.local
      // ModCap's recording bar isn't part of the app: hide it while the picture is taken.
      const conceal = (hidden: boolean) =>
        browser.tabs
          .sendMessage(tabId, { type: 'concealBar', hidden } satisfies TabPush, { frameId: 0 })
          .catch(() => {})
      await Promise.race([conceal(true), sleep(300)])
      let dataUrl: string
      try {
        dataUrl = await browser.tabs.captureVisibleTab(
          tab.windowId,
          local ? { format: 'png' } : { format: 'jpeg', quality: 60 },
        )
      } finally {
        void conceal(false)
      }
      await enqueue(tabId, [{ type: 'screenshot', dataUrl, url: tab.url, ts: now }])
    } catch {
      // Tab not capturable (devtools, chrome://, minimized window). Skip quietly.
    }
  }

  /* ------------------------- connect (one-click) -------------------- */

  async function connectRequest(raw: unknown): Promise<Result<{ participantName: string }>> {
    const parsed = ConnectConfig.safeParse(raw)
    if (!parsed.success) return { ok: false, error: 'This page has an invalid ModFactory config.' }
    if (!parsed.data.code)
      return {
        ok: false,
        error: 'This link is incomplete. Ask your ModFactory admin for a new one.',
      }
    const links = await getLinks()
    const serverUrl = normalizeServerUrl(parsed.data.serverUrl)
    const same = links.find(
      (l) => l.serverUrl === serverUrl && l.project.id === parsed.data.project?.id,
    )
    const requestId = crypto.randomUUID()
    const pending: PendingConnect = {
      config: parsed.data,
      replaces: same ? { participantName: same.participant.name } : null,
      others: links.filter((l) => l !== same).map((l) => l.project.name),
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
        return unlink(msg.linkKey)
      case 'setDestination':
        await setDestination(msg.destination)
        return { ok: true }
      case 'setStandalone':
        await setStandalone(msg.on)
        if (msg.on) await setDestination(LOCAL)
        return { ok: true }
      case 'openSave':
        await openSave(msg.captureId)
        return { ok: true }
      case 'checkLink':
        return checkLink()
      case 'dismissLastCapture':
        await setLastCapture(null)
        return { ok: true }
      case 'startCapture':
        return startCapture(msg.target)
      case 'declineRequest':
        return declineRequest(msg.linkKey, msg.requestId)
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
      case 'narration':
        await addNarration(msg.lines)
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
