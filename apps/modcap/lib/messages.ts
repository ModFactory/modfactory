/**
 * Messages between ModCap's own contexts (popup, confirm window, content scripts)
 * and the background service worker. Page <-> extension messages live in
 * @modfactory/shared (PAGE_MSG) because the server's /connect page speaks them too.
 */
import type { CaptureEvent, ConnectConfig, ExtLinkResponse } from '@modfactory/shared'

/** A capture event as recorded in a tab: absolute timestamp, `t` is filled in by the background. */
export type TabEvent = DistributiveOmit<CaptureEvent, 't'> & { ts: number }
type DistributiveOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never

export interface PublicState {
  version: string
  serverUrl: string
  linked: boolean
  participant: ExtLinkResponse['participant'] | null
  project: ExtLinkResponse['project'] | null
  flow: { id: string; startedAt: number; eventCount: number; pending: number } | null
  /** Last finished flow, with its console URL. Cleared when the next flow starts. */
  lastFlow: { id: string; url: string; eventCount: number; endedAt: number } | null
  lastError: string | null
}

export type BgRequest =
  | { type: 'getState' }
  | { type: 'link'; serverUrl: string; code: string }
  | { type: 'unlink' }
  | { type: 'dismissLastFlow' }
  /** popup opened: verify the link still works on the server */
  | { type: 'checkLink' }
  | { type: 'startFlow' }
  | { type: 'stopFlow' }
  /** content script -> bg: is this tab being captured? */
  | { type: 'captureStatus' }
  /** content script -> bg: events recorded in this tab */
  | { type: 'capture'; events: TabEvent[] }
  /** content script on a /connect page -> bg: the user clicked Connect */
  | { type: 'connectRequest'; config: unknown }
  /** confirm window -> bg */
  | { type: 'getConnectRequest'; requestId: string }
  | { type: 'connectDecision'; requestId: string; accept: boolean }

/** bg -> content script, pushed when capture starts or stops. */
export type TabPush = { type: 'captureStatus'; capturing: boolean; startedAt: number | null }

export type Result<T = object> = ({ ok: true } & T) | { ok: false; error: string }

export interface CaptureStatus {
  capturing: boolean
  startedAt: number | null
}

export interface PendingConnect {
  config: ConnectConfig
  alreadyLinked: { serverUrl: string; participantName: string | null } | null
}

export async function sendToBackground<T>(msg: BgRequest): Promise<T> {
  return (await browser.runtime.sendMessage(msg)) as T
}
