import type {
  CaptureStatus,
  FindingKind,
  ParticipantAccess,
  RequestStatus,
} from '@modfactory/shared'

export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message)
  }
}

async function request<T>(method: string, path: string, body?: unknown): Promise<T> {
  const res = await fetch(`/api${path}`, {
    method,
    credentials: 'same-origin',
    headers: body === undefined ? undefined : { 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  const data = await res.json().catch(() => ({}))
  if (!res.ok) {
    const msg =
      (data as { error?: unknown }).error ??
      (data as { message?: unknown }).message ??
      res.statusText
    throw new ApiError(typeof msg === 'string' ? msg : 'Request failed', res.status)
  }
  return data as T
}

export const api = {
  get: <T>(path: string) => request<T>('GET', path),
  post: <T>(path: string, body: unknown = {}) => request<T>('POST', path, body),
  patch: <T>(path: string, body: unknown) => request<T>('PATCH', path, body),
  del: <T>(path: string) => request<T>('DELETE', path),
}

/* ----------------------------- response types ----------------------------- */

export interface Info {
  name: string
  version: string
  publicUrl: string
  mcpUrl: string
  modcapInstallUrl: string | null
  modcap: {
    /** Version of the ModCap build this server ships, if built. */
    version: string | null
    downloadUrl: string | null
    storeUrl: string | null
  }
}

export interface User {
  id: string
  username: string
  displayName: string | null
  role: 'owner' | 'admin' | 'member'
}

export interface Project {
  id: string
  name: string
  targetUrl: string | null
  description: string | null
  createdAt: string
  flowCount?: number
  captureCount?: number
}

export interface Participant {
  id: string
  projectId: string
  name: string
  role: string | null
  email: string | null
  access: ParticipantAccess
  invitedAt: string | null
  inviteExpiresAt: string | null
  /** Where the current invite was emailed, if this server sent it. */
  inviteEmailedTo: string | null
  linkedAt: string | null
  lastSeenAt: string | null
  modcapVersion: string | null
  /** Disabled participants keep their captures but have no access and can't be asked. */
  disabledAt: string | null
  createdAt: string
}

/** A new one-time connect link, with the invite message to send. */
export interface Invite {
  participant: Participant
  project: { id: string; name: string }
  url: string
  code: string
  expiresAt: string
  message: { subject: string; text: string }
  /** Whether the server emailed it. Otherwise the admin sends it themselves. */
  email:
    | { status: 'sent'; to: string }
    | { status: 'not_configured' }
    | { status: 'no_address' }
    | { status: 'failed'; to: string; error: string }
}

/** Whether this server emails invites. */
export type EmailStatus =
  | { configured: true; from: string; host: string }
  | { configured: false; problem: string | null }

/** A named business task, e.g. "Add Customer", with how far along its captures are. */
export interface FlowSummary {
  id: string
  projectId: string
  projectName: string
  name: string
  description: string | null
  tags: string[]
  createdAt: string
  captureCount: number
  processedCount: number
  unprocessedCount: number
  openRequestCount: number
  lastCapturedAt: string | null
}

export interface Flow {
  id: string
  projectId: string
  name: string
  description: string | null
  tags: string[]
  createdAt: string
  project: { id: string; name: string; targetUrl: string | null }
}

/** One participant's recording of a flow. */
export interface CaptureSummary {
  id: string
  projectId: string
  projectName: string
  flowId: string
  flowName: string
  /** A person's name for it (an exception case, a bug demo). Never set by the AI. */
  name: string | null
  /** The AI's one-line description, from processing. */
  title: string | null
  status: CaptureStatus
  eventCount: number
  startedAt: string
  endedAt: string | null
  processedAt: string | null
  processedByModel: string | null
  participantId: string
  participantName: string
  participantRole: string | null
}

export interface Capture {
  id: string
  projectId: string
  flowId: string
  participantId: string
  /** A person's name for it (an exception case, a bug demo). Never set by the AI. */
  name: string | null
  /** The AI's one-line description, from processing. */
  title: string | null
  summary: string | null
  status: CaptureStatus
  startUrl: string | null
  eventCount: number
  startedAt: string
  endedAt: string | null
  processedAt: string | null
  processedByModel: string | null
  processedByClient: string | null
  flow: { id: string; name: string; description: string | null }
  participant: { id: string; name: string; role: string | null }
  project: { id: string; name: string; targetUrl: string | null }
  processedBy: { id: string; displayName: string | null; username: string } | null
  /** The capture request it answered, if any. */
  request: { id: string; note: string | null } | null
}

/** An admin asking a participant to capture a flow. */
export interface CaptureRequest {
  id: string
  projectId: string
  flowId: string
  flowName: string
  participantId: string
  participantName: string
  participantRole: string | null
  note: string | null
  status: RequestStatus
  captureId: string | null
  requestedBy: string | null
  createdAt: string
  updatedAt: string
}

export interface Finding {
  id: string
  projectId: string
  captureId: string | null
  kind: FindingKind
  title: string
  body: string | null
  data: Record<string, unknown>
  eventRefs: number[]
  createdByModel: string | null
  createdByUser: string | null
  createdAt: string
}

/** One event on a capture's timeline. */
export interface TimelineEvent {
  seq: number
  t: number
  type: string
  payload: Record<string, unknown>
}

export interface Token {
  id: string
  name: string
  lastUsedAt: string | null
  lastClient: string | null
  revokedAt: string | null
  createdAt: string
}
