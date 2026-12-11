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

/** A capture event as recorded in a tab: absolute timestamp, `t` is filled in by the background. */
export type TabEvent = DistributiveOmit<CaptureEvent, 't'> & { ts: number }
type DistributiveOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never

/** A project ModCap is linked to, as the popup lists it. */
export interface LinkSummary {
  /** linkKey(): the server plus the participant. */
  key: string
  serverUrl: string
  project: ExtLinkResponse['project']
  participant: ExtLinkResponse['participant']
}

/** A capture request, with the project link it came through. */
export type LinkedRequest = ExtRequest & { linkKey: string; projectName: string }

export interface PublicState {
  version: string
  /** Linked to at least one project. */
  linked: boolean
  links: LinkSummary[]
  /** Where the next capture goes: a link's key, or LOCAL ('local') for this computer. */
  destination: string
  /** The participant chose to record without ModFactory. */
  standalone: boolean
  /** The capture being recorded right now. */
  capture: {
    id: string
    startedAt: number
    eventCount: number
    pending: number
    flowName: string | null
    /** Saved on this computer. */
    local: boolean
    projectName: string | null
  } | null
  /** Last finished capture. Cleared when the next one starts. */
  lastCapture: {
    id: string
    /** Its page in the ModFactory console. Null for a local capture. */
    url: string | null
    eventCount: number
    endedAt: number
    flowName: string | null
    local: boolean
    /** A local capture written to a folder (no longer waiting in ModCap). */
    saved: boolean
    projectName: string | null
  } | null
  /** Local captures waiting to be written to a folder, newest first. */
  unsaved: { id: string; name: string | null; startedAt: number; eventCount: number }[]
  /** Open capture requests from every linked project: the admins asked for these flows. */
  requests: LinkedRequest[]
  /**
   * The destination project's flows to pick from. Null: that server is from before flows.
   * Empty for this computer.
   */
  flows: ExtFlow[] | null
  lastError: string | null
  mic: {
    status: MicStatus
    label: string | null
    /** Recording narration in the current capture right now. */
    live: boolean
    /** Narration clips written out in the current capture. */
    clips: number
    /** Clips still being written out. */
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
  /** Remove one project link. */
  | { type: 'unlink'; linkKey: string }
  /** popup: "Save to" changed */
  | { type: 'setDestination'; destination: string }
  /** popup: record without ModFactory (true), or show the link form again (false) */
  | { type: 'setStandalone'; on: boolean }
  /** popup: open the Save page for a local capture */
  | { type: 'openSave'; captureId: string }
  | { type: 'dismissLastCapture' }
  /** popup opened: verify the link still works, and fetch requests and flows */
  | { type: 'checkLink' }
  | { type: 'startCapture'; target: CaptureTarget }
  | { type: 'stopCapture' }
  /** popup or request window: the participant won't capture this one */
  | { type: 'declineRequest'; linkKey: string; requestId: string }
  /** content script -> bg: is this tab being captured? */
  | { type: 'captureStatus' }
  /** content script -> bg: events recorded in this tab */
  | { type: 'capture'; events: TabEvent[] }
  /** content script on a /connect page -> bg: the user clicked Connect */
  | { type: 'connectRequest'; config: unknown }
  /** confirm window -> bg */
  | { type: 'getConnectRequest'; requestId: string }
  | { type: 'connectDecision'; requestId: string; accept: boolean }
  /** offscreen recorder -> bg: what the participant said in one clip, written out */
  | { type: 'narration'; lines: Narration[] }
  /** offscreen recorder -> bg: every 2 s while recording */
  | { type: 'micHealth'; health: MicHealth }
  /** extension page -> bg: what Chrome says about mic permission now */
  | { type: 'micPermission'; state: PermissionState | 'unknown' }
  | { type: 'openMicSetup' }

/**
 * Where a new capture goes. To a project (`linkKey`): answer a request, pick a flow, or name
 * a new one; no flow only for a server from before flows, which names it after the page.
 * Or to this computer, with an optional name.
 */
export type CaptureTarget =
  | ({ linkKey: string } & ({ requestId: string } | { flowId: string } | { flowName: string }))
  | { linkKey: string }
  | { local: true; name?: string }

/** bg -> offscreen recorder */
export type OffscreenRequest =
  | { target: 'offscreen'; type: 'start'; deviceId: string; captureStartedAt: number }
  | { target: 'offscreen'; type: 'stop' }

/** bg -> content script, pushed when capture starts or stops. */
export type TabPush =
  | { type: 'captureStatus'; capturing: boolean; startedAt: number | null }
  /** bg -> top frame: hide the recording bar for a screenshot (answers once it's off screen) */
  | { type: 'concealBar'; hidden: boolean }

export type Result<T = object> = ({ ok: true } & T) | { ok: false; error: string }

export interface CaptureStatus {
  capturing: boolean
  startedAt: number | null
}

export interface PendingConnect {
  config: ConnectConfig
  /** Already linked to this project: the new link replaces that one. */
  replaces: { participantName: string } | null
  /** The other projects ModCap stays linked to. */
  others: string[]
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
  /** Clips being written out now. */
  transcribing: number
  /** Clips written out so far. */
  transcribed: number
  /** Why speech can't be written out, if it can't. */
  failure: string | null
}

/** One line the participant said, ms since the capture started. */
export interface Narration {
  t: number
  tEnd: number
  text: string
}
