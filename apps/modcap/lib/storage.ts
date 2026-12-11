import type { ExtLinkResponse } from '@modfactory/shared'

/**
 * A link to one project on a ModFactory server, made from a participant's invite link.
 * ModCap keeps one per project it has been invited to, possibly on different servers.
 */
export interface ProjectLink {
  serverUrl: string
  token: string
  participant: ExtLinkResponse['participant']
  project: ExtLinkResponse['project']
}

/** Names a link: the server plus the participant (one participant per project). */
export const linkKey = (l: Pick<ProjectLink, 'serverUrl' | 'participant'>) =>
  `${l.serverUrl}#${l.participant.id}`

/** Where the next capture goes: a project link's key, or this computer. */
export const LOCAL = 'local'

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
  /**
   * The project link it is sent to. Missing: saved on this computer when `local`, else
   * started by ModCap 0.3, which had one link (the first one now).
   */
  linkKey?: string
  /** Saved on this computer, not sent to a server. Events wait in IndexedDB (localStore). */
  local?: boolean
  /** What the participant called it. Local captures only: a server capture has its flow. */
  name?: string
}

/** The most recent finished capture, so the popup can offer "View in ModFactory". */
export interface LastCapture {
  id: string
  /** Empty for a local capture. */
  serverUrl: string
  local?: boolean
  eventCount: number
  endedAt: number
  flowName?: string
  legacy?: boolean
  projectName?: string
}

// The keys are from ModCap 0.2, when a capture was called a flow. Kept, so a recording in
// progress survives the update.
const LAST_CAPTURE_KEY = 'lastFlow'
const CAPTURE_KEY = 'flow'
/** ModCap 0.3's single link. Read once, into LINKS_KEY. */
const OLD_LINK_KEY = 'link'
const LINKS_KEY = 'links'
const DESTINATION_KEY = 'destination'
const STANDALONE_KEY = 'standalone'
const QUEUE_KEY = 'queue'
const SEEN_REQUESTS_KEY = 'seenRequests'

/** The project links, oldest first. Moves ModCap 0.3's single link over on first read. */
export async function getLinks(): Promise<ProjectLink[]> {
  const got = await browser.storage.local.get([LINKS_KEY, OLD_LINK_KEY])
  if (Array.isArray(got[LINKS_KEY])) return got[LINKS_KEY] as ProjectLink[]
  const old = got[OLD_LINK_KEY] as Partial<ProjectLink> | undefined
  const links =
    old?.token && old.serverUrl && old.participant && old.project ? [old as ProjectLink] : []
  await browser.storage.local.set({ [LINKS_KEY]: links })
  await browser.storage.local.remove(OLD_LINK_KEY)
  return links
}

export const setLinks = (links: ProjectLink[]) => browser.storage.local.set({ [LINKS_KEY]: links })

/** The link with this key, if ModCap still has it. */
export async function getLinkByKey(key: string | undefined): Promise<ProjectLink | null> {
  const links = await getLinks()
  return (key ? links.find((l) => linkKey(l) === key) : links[0]) ?? null
}

/** The server a capture goes to; null for a local capture or a link since removed. */
export const linkOf = (capture: Pick<CaptureState, 'local' | 'linkKey'>) =>
  capture.local ? Promise.resolve(null) : getLinkByKey(capture.linkKey)

/**
 * Where the popup's "Save to" points: a link's key or LOCAL. Falls back to the first link,
 * or this computer with no links, when the chosen one is gone.
 */
export async function getDestination(): Promise<string> {
  const [links, got] = await Promise.all([getLinks(), browser.storage.local.get(DESTINATION_KEY)])
  const chosen = got[DESTINATION_KEY] as string | undefined
  if (chosen === LOCAL || links.some((l) => linkKey(l) === chosen)) return chosen as string
  const first = links[0]
  return first ? linkKey(first) : LOCAL
}

export const setDestination = (key: string) => browser.storage.local.set({ [DESTINATION_KEY]: key })

/** The participant chose to record without ModFactory, saving on this computer. */
export async function getStandalone(): Promise<boolean> {
  const { [STANDALONE_KEY]: on } = await browser.storage.local.get(STANDALONE_KEY)
  return on === true
}

export const setStandalone = (on: boolean) => browser.storage.local.set({ [STANDALONE_KEY]: on })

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
