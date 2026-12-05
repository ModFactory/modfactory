import type { FindingKind, FlowStatus } from '@modfactory/shared'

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
  /** Local speech-to-text for narration. */
  transcription: {
    status: 'off' | 'idle' | 'loading' | 'ready' | 'error'
    model: string
    error: string | null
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
}

export interface Participant {
  id: string
  name: string
  role: string | null
  code: string
  linkedAt: string | null
  lastSeenAt: string | null
  modcapVersion: string | null
  createdAt: string
}

export interface FlowSummary {
  id: string
  projectId: string
  projectName: string
  title: string | null
  status: FlowStatus
  eventCount: number
  startedAt: string
  endedAt: string | null
  processedAt: string | null
  processedByModel: string | null
  participantId: string
  participantName: string
  participantRole: string | null
}

export interface Flow {
  id: string
  projectId: string
  participantId: string
  title: string | null
  summary: string | null
  status: FlowStatus
  startUrl: string | null
  eventCount: number
  startedAt: string
  endedAt: string | null
  processedAt: string | null
  processedByModel: string | null
  processedByClient: string | null
  participant: { id: string; name: string; role: string | null }
  project: { id: string; name: string; targetUrl: string | null }
  processedBy: { id: string; displayName: string | null; username: string } | null
}

export interface Finding {
  id: string
  projectId: string
  flowId: string | null
  kind: FindingKind
  title: string
  body: string | null
  data: Record<string, unknown>
  eventRefs: number[]
  createdByModel: string | null
  createdByUser: string | null
  createdAt: string
}

export interface FlowEvent {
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
