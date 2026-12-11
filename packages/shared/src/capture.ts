import { z } from 'zod'

/**
 * Everything ModCap records lands on one timeline as a CaptureEvent.
 * `t` is milliseconds since the capture started, so events from different
 * sources (DOM, network, mic) line up.
 */

const base = {
  t: z.number().int().nonnegative(),
  url: z.string().optional(),
}

export const ClickEvent = z.object({
  ...base,
  type: z.literal('click'),
  selector: z.string(),
  text: z.string().max(500).optional(),
  x: z.number().optional(),
  y: z.number().optional(),
})

export const InputEvent = z.object({
  ...base,
  type: z.literal('input'),
  selector: z.string(),
  label: z.string().max(500).optional(),
  inputType: z.string().optional(),
  /** Masked for password fields and anything matching the project's redaction rules. */
  value: z.string().max(5000).optional(),
  masked: z.boolean().default(false),
})

export const NavigationEvent = z.object({
  ...base,
  type: z.literal('navigation'),
  url: z.string(),
  title: z.string().optional(),
  kind: z.enum(['load', 'pushState', 'replaceState', 'popstate', 'hashchange']).default('load'),
})

export const NetworkEvent = z.object({
  ...base,
  type: z.literal('network'),
  method: z.string(),
  requestUrl: z.string(),
  status: z.number().int().optional(),
  durationMs: z.number().nonnegative().optional(),
  requestHeaders: z.record(z.string(), z.string()).optional(),
  requestBody: z.string().optional(),
  responseHeaders: z.record(z.string(), z.string()).optional(),
  responseBody: z.string().optional(),
  truncated: z.boolean().default(false),
  initiator: z.enum(['fetch', 'xhr', 'other']).default('other'),
})

export const TranscriptEvent = z.object({
  ...base,
  type: z.literal('transcript'),
  text: z.string(),
  /** End of the utterance, ms since the capture started. */
  tEnd: z.number().int().nonnegative().optional(),
  confidence: z.number().min(0).max(1).optional(),
})

export const ScreenshotEvent = z.object({
  ...base,
  type: z.literal('screenshot'),
  /** Either a blob id already uploaded, or an inline data URL the server will store as a blob. */
  blobId: z.string().optional(),
  dataUrl: z.string().optional(),
  width: z.number().int().optional(),
  height: z.number().int().optional(),
})

/** A clip of the participant's narration, stored as a blob. Its transcript arrives as transcript events. */
export const AudioEvent = z.object({
  ...base,
  type: z.literal('audio'),
  blobId: z.string(),
  durationMs: z.number().int().nonnegative(),
})

export const MarkerEvent = z.object({
  ...base,
  type: z.literal('marker'),
  label: z.string(),
})

export const CaptureEvent = z.discriminatedUnion('type', [
  ClickEvent,
  InputEvent,
  NavigationEvent,
  NetworkEvent,
  TranscriptEvent,
  ScreenshotEvent,
  AudioEvent,
  MarkerEvent,
])
export type CaptureEvent = z.infer<typeof CaptureEvent>
export type CaptureEventType = CaptureEvent['type']

export const CaptureStatus = z.enum(['capturing', 'unprocessed', 'processing', 'processed'])
export type CaptureStatus = z.infer<typeof CaptureStatus>

/**
 * A capture request: an admin asking a participant to capture a flow.
 * pending → in_progress (recording started) → captured; or declined by the participant,
 * or cancelled by an admin.
 */
export const RequestStatus = z.enum(['pending', 'in_progress', 'captured', 'declined', 'cancelled'])
export type RequestStatus = z.infer<typeof RequestStatus>

/** Requests still waiting on the participant. ModCap's badge counts these. */
export const OPEN_REQUEST_STATUSES = ['pending', 'in_progress'] as const satisfies RequestStatus[]
