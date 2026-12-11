import { DEFAULT_SERVER_URL, type ExtLinkResponse } from '@modfactory/shared'

/** Long-lived link to a ModFactory server. chrome.storage.local. */
export interface LinkState {
  serverUrl: string
  token: string | null
  participant: ExtLinkResponse['participant'] | null
  project: ExtLinkResponse['project'] | null
}

/** The capture being recorded right now. chrome.storage.local, so it survives SW restarts. */
export interface CaptureState {
  id: string
  startedAt: number
  /** Next sequence number to assign. Also the number of events recorded. */
  nextSeq: number
  tabIds: number[]
  /** Which flow it is a capture of. Missing for captures started by ModCap 0.2. */
  flow?: { id: string; name: string }
  /** Started on a server from before flows (ModCap 0.2's /api/ext/flows routes). */
  legacy?: boolean
}

/** The most recent finished capture, so the popup can offer "View in ModFactory". */
export interface LastCapture {
  id: string
  serverUrl: string
  eventCount: number
  endedAt: number
  flowName?: string
  legacy?: boolean
}

// The keys are from ModCap 0.2, when a capture was called a flow. Kept, so a recording in
// progress survives the update.
const LAST_CAPTURE_KEY = 'lastFlow'
const CAPTURE_KEY = 'flow'
const LINK_KEY = 'link'
const QUEUE_KEY = 'queue'
const SEEN_REQUESTS_KEY = 'seenRequests'

export const defaultLink = (): LinkState => ({
  serverUrl: DEFAULT_SERVER_URL,
  token: null,
  participant: null,
  project: null,
})

export async function getLink(): Promise<LinkState> {
  const { [LINK_KEY]: link } = await browser.storage.local.get(LINK_KEY)
  return { ...defaultLink(), ...(link as Partial<LinkState> | undefined) }
}

export const setLink = (link: LinkState) => browser.storage.local.set({ [LINK_KEY]: link })

export async function getCapture(): Promise<CaptureState | null> {
  const { [CAPTURE_KEY]: capture } = await browser.storage.local.get(CAPTURE_KEY)
  return (capture as CaptureState | undefined) ?? null
}

export const setCapture = (capture: CaptureState | null) =>
  capture
    ? browser.storage.local.set({ [CAPTURE_KEY]: capture })
    : browser.storage.local.remove(CAPTURE_KEY)

/**
 * Unsent events. Kept in chrome.storage.session: it survives service worker
 * restarts (the common case) without filling disk with screenshots.
 */
export async function loadQueue<T>(): Promise<T[]> {
  const { [QUEUE_KEY]: queue } = await browser.storage.session.get(QUEUE_KEY)
  return (queue as T[] | undefined) ?? []
}

export async function saveQueue<T>(queue: T[]): Promise<void> {
  try {
    await browser.storage.session.set({ [QUEUE_KEY]: queue })
  } catch {
    // Over quota (big screenshots): persist without image data rather than lose the rest.
    const slim = queue.map((e) => {
      const ev = e as { type?: string; dataUrl?: string }
      return ev.type === 'screenshot' && ev.dataUrl ? { ...ev, dataUrl: undefined } : e
    })
    await browser.storage.session.set({ [QUEUE_KEY]: slim }).catch(() => {})
  }
}

export async function getLastCapture(): Promise<LastCapture | null> {
  const { [LAST_CAPTURE_KEY]: last } = await browser.storage.local.get(LAST_CAPTURE_KEY)
  return (last as LastCapture | undefined) ?? null
}

export const setLastCapture = (last: LastCapture | null) =>
  last
    ? browser.storage.local.set({ [LAST_CAPTURE_KEY]: last })
    : browser.storage.local.remove(LAST_CAPTURE_KEY)

/** Capture requests ModCap has already prompted for, so each one prompts once. */
export async function getSeenRequests(): Promise<string[]> {
  const { [SEEN_REQUESTS_KEY]: seen } = await browser.storage.local.get(SEEN_REQUESTS_KEY)
  return (seen as string[] | undefined) ?? []
}

export const setSeenRequests = (ids: string[]) =>
  // Only open requests are kept, so this stays small.
  browser.storage.local.set({ [SEEN_REQUESTS_KEY]: ids.slice(-200) })
