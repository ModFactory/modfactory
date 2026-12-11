/**
 * Messages between ModCap's own contexts (popup, confirm window, content scripts)
 * and the background service worker. Page <-> extension messages live in
 * @modfactory/shared (PAGE_MSG) because the server's /connect page speaks them too.
 */
import type {
  CaptureEvent,
  ConnectConfig,
  ExtFlow,
  ExtLinkResponse,
  ExtRequest,
  MicStatus,
} from '@modfactory/shared'
import type { Clip } from './mic'

/** A capture event as recorded in a tab: absolute timestamp, `t` is filled in by the background. */
export type TabEvent = DistributiveOmit<CaptureEvent, 't'> & { ts: number }
type DistributiveOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never

export interface PublicState {
  version: string
  serverUrl: string
  linked: boolean
  participant: ExtLinkResponse['participant'] | null
  project: ExtLinkResponse['project'] | null
  /** The capture being recorded right now. */
  capture: {
    id: string
    startedAt: number
    eventCount: number
    pending: number
    flowName: string | null
  } | null
  /** Last finished capture, with its console URL. Cleared when the next one starts. */
  lastCapture: {
    id: string
    url: string
    eventCount: number
    endedAt: number
    flowName: string | null
  } | null
  /** Open capture requests: the admin asked this participant to capture these flows. */
  requests: ExtRequest[]
  /** The project's flows to pick from. Null: the server is from before flows. */
  flows: ExtFlow[] | null
  lastError: string | null
  mic: {
    status: MicStatus
    label: string | null
    /** Recording narration in the current capture right now. */
    live: boolean
    /** Narration clips sent and transcribed in the current capture. */
    clips: number
    /** Clips still uploading or being transcribed. */
    pending: number
    /** Why narration isn't being recorded, if it should be. */
    error: string | null
    /** Recording, from the latest health report: is the participant's voice coming through? */
    hearing: 'yes' | 'quiet' | 'no-audio' | null
  }
}

export type BgRequest =
  | { type: 'getState' }
  | { type: 'link'; serverUrl: string; code: string }
  | { type: 'unlink' }
  | { type: 'dismissLastCapture' }
  /** popup opened: verify the link still works, and fetch requests and flows */
  | { type: 'checkLink' }
  | { type: 'startCapture'; target: CaptureTarget }
  | { type: 'stopCapture' }
  /** popup or request window: the participant won't capture this one */
  | { type: 'declineRequest'; requestId: string }
  /** content script -> bg: is this tab being captured? */
  | { type: 'captureStatus' }
  /** content script -> bg: events recorded in this tab */
  | { type: 'capture'; events: TabEvent[] }
  /** content script on a /connect page -> bg: the user clicked Connect */
  | { type: 'connectRequest'; config: unknown }
  /** confirm window -> bg */
  | { type: 'getConnectRequest'; requestId: string }
  | { type: 'connectDecision'; requestId: string; accept: boolean }
  /** offscreen recorder -> bg: one clip of narration */
  | { type: 'audioClip'; clip: Clip }
  /** offscreen recorder -> bg: every 2 s while recording */
  | { type: 'micHealth'; health: MicHealth }
  /** extension page -> bg: what Chrome says about mic permission now */
  | { type: 'micPermission'; state: PermissionState | 'unknown' }
  | { type: 'openMicSetup' }

/**
 * Which flow a new capture is for: answer a request, pick a flow, or name a new one.
 * Empty only for a server from before flows, which names the capture after the page.
 */
export type CaptureTarget =
  | { requestId: string }
  | { flowId: string }
  | { flowName: string }
  | Record<string, never>

/** bg -> offscreen recorder */
export type OffscreenRequest =
  | { target: 'offscreen'; type: 'start'; deviceId: string; captureStartedAt: number }
  | { target: 'offscreen'; type: 'stop' }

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

/** What the recorder sees, every 2 s. Levels are RMS, 0..1. */
export interface MicHealth {
  /** Loudest 30 ms in the last 2 s. */
  peak: number
  /** Background noise level. */
  floor: number
  /** Clips cut so far. */
  clips: number
  speaking: boolean
  /** Audio frames received from Chrome so far. Stuck at 0: Chrome isn't delivering audio. */
  frames: number
  track: 'live' | 'muted' | 'ended'
}
