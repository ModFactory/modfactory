import { z } from 'zod'
import { CaptureEvent, RequestStatus } from './capture.ts'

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

/** The flows of the participant's project, for ModCap's flow picker. */
export const ExtFlow = z.object({
  id: z.string(),
  name: z.string(),
  description: z.string().nullable(),
})
export type ExtFlow = z.infer<typeof ExtFlow>

export const ExtFlowsResponse = z.object({ flows: z.array(ExtFlow) })
export type ExtFlowsResponse = z.infer<typeof ExtFlowsResponse>

/** A capture request, as ModCap shows it to the participant. */
export const ExtRequest = z.object({
  id: z.string(),
  flow: ExtFlow,
  /** What the admin wrote when asking, e.g. "Start from the Customers screen". */
  note: z.string().nullable(),
  status: RequestStatus,
  requestedBy: z.string().nullable(),
  createdAt: z.string(),
})
export type ExtRequest = z.infer<typeof ExtRequest>

/** The participant's open requests (pending or in progress), oldest first. */
export const ExtRequestsResponse = z.object({ requests: z.array(ExtRequest) })
export type ExtRequestsResponse = z.infer<typeof ExtRequestsResponse>

/**
 * Start capturing. Say which flow it is: answer a request (requestId), pick a flow
 * (flowId), or name a new one (flowName).
 */
export const ExtStartCaptureRequest = z
  .object({
    requestId: z.string().optional(),
    flowId: z.string().optional(),
    flowName: z.string().trim().min(1).max(200).optional(),
    startUrl: z.string().optional(),
    startedAt: z.iso.datetime().optional(),
  })
  .refine((b) => b.requestId || b.flowId || b.flowName, {
    message: 'Say which flow this capture is for: requestId, flowId or flowName.',
  })
export type ExtStartCaptureRequest = z.infer<typeof ExtStartCaptureRequest>

export const ExtStartCaptureResponse = z.object({
  captureId: z.string(),
  flow: z.object({ id: z.string(), name: z.string() }),
})
export type ExtStartCaptureResponse = z.infer<typeof ExtStartCaptureResponse>

export const ExtAppendEventsRequest = z.object({
  /** Client-side sequence of the first event in this batch, for idempotent retries. */
  fromSeq: z.number().int().nonnegative(),
  events: z.array(CaptureEvent).max(500),
})
export type ExtAppendEventsRequest = z.infer<typeof ExtAppendEventsRequest>

export const ExtStopCaptureRequest = z.object({
  endedAt: z.iso.datetime().optional(),
  totalEvents: z.number().int().nonnegative().optional(),
})
export type ExtStopCaptureRequest = z.infer<typeof ExtStopCaptureRequest>

/**
 * Legacy (ModCap 0.2 and earlier): POST /api/ext/flows started a recording, then called a
 * "flow". The server still accepts it and files the capture under a new flow of its own.
 */
export const LegacyExtStartFlowRequest = z.object({
  title: z.string().max(200).optional(),
  startUrl: z.string().optional(),
  startedAt: z.iso.datetime().optional(),
})
export type LegacyExtStartFlowRequest = z.infer<typeof LegacyExtStartFlowRequest>

/** Legacy: `flowId` is the capture's id. */
export const LegacyExtStartFlowResponse = z.object({ flowId: z.string() })
export type LegacyExtStartFlowResponse = z.infer<typeof LegacyExtStartFlowResponse>

/**
 * One clip of narration: 16 kHz mono 16-bit PCM WAV, base64. ModCap cuts clips at
 * pauses, so sentences aren't split; the server stores the clip and transcribes it.
 */
export const ExtAudioRequest = z.object({
  /** Start of the clip, ms since the capture started. */
  t: z.number().int().nonnegative(),
  durationMs: z.number().int().positive().max(120_000),
  wav: z.string().max(8_000_000),
})
export type ExtAudioRequest = z.infer<typeof ExtAudioRequest>

export const ExtAudioResponse = z.object({
  blobId: z.string(),
  /** Transcribed segments, already shifted onto the capture's timeline. */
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
  | { type: 'flow.changed'; projectId: string; flowId: string }
  | { type: 'capture.created'; projectId: string; flowId: string; captureId: string }
  | {
      type: 'capture.updated'
      projectId: string
      flowId: string
      captureId: string
      status: string
    }
  | { type: 'capture.events'; projectId: string; captureId: string; count: number }
  | {
      type: 'request.changed'
      projectId: string
      flowId: string
      participantId: string
      requestId: string
      status: string
    }
  | {
      type: 'finding.created'
      projectId: string
      captureId: string
      findingId: string
      kind: string
    }
  /** A developer's AI called the MCP server. Throttled per token. */
  | { type: 'ai.seen'; userId: string; tokenId: string; client: string | null; at: string }
