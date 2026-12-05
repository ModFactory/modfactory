import { z } from 'zod'
import { CaptureEvent } from './capture.ts'

/* ------------------------------------------------------------------ */
/* ModCap <-> server (REST, /api/ext/*)                                */
/* ------------------------------------------------------------------ */

export const ExtLinkRequest = z.object({
  code: z.string().trim().min(4).max(12),
  modcapVersion: z.string().optional(),
  userAgent: z.string().optional(),
})
export type ExtLinkRequest = z.infer<typeof ExtLinkRequest>

export const ExtLinkResponse = z.object({
  token: z.string(),
  participant: z.object({ id: z.string(), name: z.string(), role: z.string().nullable() }),
  project: z.object({ id: z.string(), name: z.string(), targetUrl: z.string().nullable() }),
})
export type ExtLinkResponse = z.infer<typeof ExtLinkResponse>

export const ExtStartFlowRequest = z.object({
  title: z.string().max(200).optional(),
  startUrl: z.string().optional(),
  startedAt: z.iso.datetime().optional(),
})
export type ExtStartFlowRequest = z.infer<typeof ExtStartFlowRequest>

export const ExtStartFlowResponse = z.object({ flowId: z.string() })
export type ExtStartFlowResponse = z.infer<typeof ExtStartFlowResponse>

export const ExtAppendEventsRequest = z.object({
  /** Client-side sequence of the first event in this batch, for idempotent retries. */
  fromSeq: z.number().int().nonnegative(),
  events: z.array(CaptureEvent).max(500),
})
export type ExtAppendEventsRequest = z.infer<typeof ExtAppendEventsRequest>

export const ExtStopFlowRequest = z.object({
  endedAt: z.iso.datetime().optional(),
  totalEvents: z.number().int().nonnegative().optional(),
})
export type ExtStopFlowRequest = z.infer<typeof ExtStopFlowRequest>

/**
 * One clip of narration: 16 kHz mono 16-bit PCM WAV, base64. ModCap cuts clips at
 * pauses, so sentences aren't split; the server stores the clip and transcribes it.
 */
export const ExtAudioRequest = z.object({
  /** Start of the clip, ms since the flow started. */
  t: z.number().int().nonnegative(),
  durationMs: z.number().int().positive().max(120_000),
  wav: z.string().max(8_000_000),
})
export type ExtAudioRequest = z.infer<typeof ExtAudioRequest>

export const ExtAudioResponse = z.object({
  blobId: z.string(),
  /** Transcribed segments, already shifted onto the flow timeline. */
  segments: z.array(z.object({ t: z.number().int(), tEnd: z.number().int(), text: z.string() })),
  transcription: z.enum(['ok', 'off', 'failed']),
})
export type ExtAudioResponse = z.infer<typeof ExtAudioResponse>

/* ------------------------------------------------------------------ */
/* /connect page <-> ModCap (window.postMessage via content script)    */
/* ------------------------------------------------------------------ */

/** JSON payload of <meta name="modfactory-config" content="..."> on the /connect page. */
export const ConnectConfig = z.object({
  v: z.literal(1),
  serverUrl: z.url(),
  project: z.object({ id: z.string(), name: z.string() }).optional(),
  participant: z.object({ name: z.string(), role: z.string().nullable() }).optional(),
  code: z.string().optional(),
})
export type ConnectConfig = z.infer<typeof ConnectConfig>

export const PAGE_MSG = {
  /** page -> extension: are you there? */
  ping: 'modfactory:ping',
  /** extension -> page: installed, version X, linked state */
  hello: 'modfactory:hello',
  /** page -> extension: user clicked Connect */
  connect: 'modfactory:connect',
  /** extension -> page: result of the connect attempt */
  connectResult: 'modfactory:connect-result',
  /** page -> extension: open ModCap's microphone setup */
  openMicSetup: 'modfactory:open-mic-setup',
} as const

/**
 * Whether ModCap can record narration: ready, never set up, blocked in Chrome, or
 * turned off by the participant.
 */
export type MicStatus = 'ready' | 'needs-setup' | 'blocked' | 'off'

export type PageMessage =
  | { source: 'modfactory-page'; type: typeof PAGE_MSG.ping }
  | { source: 'modfactory-page'; type: typeof PAGE_MSG.connect }
  | { source: 'modfactory-page'; type: typeof PAGE_MSG.openMicSetup }
  | {
      source: 'modcap'
      type: typeof PAGE_MSG.hello
      version: string
      linked: boolean
      serverUrl?: string
      /** Absent in ModCap builds before voice capture. */
      mic?: MicStatus
      /** The microphone ModCap will record from, e.g. "MacBook Pro Microphone". */
      micLabel?: string | null
    }
  | {
      source: 'modcap'
      type: typeof PAGE_MSG.connectResult
      ok: boolean
      error?: string
      participantName?: string
    }

/* ------------------------------------------------------------------ */
/* Server -> console live updates (SSE, /api/stream)                   */
/* ------------------------------------------------------------------ */

export type LiveEvent =
  | { type: 'participant.linked'; projectId: string; participantId: string }
  | { type: 'flow.created'; projectId: string; flowId: string }
  | { type: 'flow.updated'; projectId: string; flowId: string; status: string }
  | { type: 'flow.events'; projectId: string; flowId: string; count: number }
  | { type: 'finding.created'; projectId: string; flowId: string; findingId: string; kind: string }
  /** A developer's AI called the MCP server. Throttled per token. */
  | { type: 'ai.seen'; userId: string; tokenId: string; client: string | null; at: string }
