import { DEFAULT_SERVER_URL, type ExtLinkResponse } from '@modfactory/shared'

/** Long-lived link to a ModFactory server. chrome.storage.local. */
export interface LinkState {
  serverUrl: string
  token: string | null
  participant: ExtLinkResponse['participant'] | null
  project: ExtLinkResponse['project'] | null
}

/** The flow being captured right now. chrome.storage.local, so it survives SW restarts. */
export interface FlowState {
  id: string
  startedAt: number
  /** Next sequence number to assign. Also the number of events recorded. */
  nextSeq: number
  tabIds: number[]
}

/** The most recent finished flow, so the popup can offer "View in ModFactory". */
export interface LastFlow {
  id: string
  serverUrl: string
  eventCount: number
  endedAt: number
}

const LAST_FLOW_KEY = 'lastFlow'
const LINK_KEY = 'link'
const FLOW_KEY = 'flow'
const QUEUE_KEY = 'queue'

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

export async function getFlow(): Promise<FlowState | null> {
  const { [FLOW_KEY]: flow } = await browser.storage.local.get(FLOW_KEY)
  return (flow as FlowState | undefined) ?? null
}

export const setFlow = (flow: FlowState | null) =>
  flow ? browser.storage.local.set({ [FLOW_KEY]: flow }) : browser.storage.local.remove(FLOW_KEY)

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

export async function getLastFlow(): Promise<LastFlow | null> {
  const { [LAST_FLOW_KEY]: last } = await browser.storage.local.get(LAST_FLOW_KEY)
  return (last as LastFlow | undefined) ?? null
}

export const setLastFlow = (last: LastFlow | null) =>
  last
    ? browser.storage.local.set({ [LAST_FLOW_KEY]: last })
    : browser.storage.local.remove(LAST_FLOW_KEY)
