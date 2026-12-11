import {
  type ExtAppendEventsRequest,
  type ExtAudioRequest,
  type ExtAudioResponse,
  type ExtFlowsResponse,
  type ExtLinkResponse,
  type ExtRequestsResponse,
  type ExtStartCaptureRequest,
  type ExtStartCaptureResponse,
  type ExtStopCaptureRequest,
  type LegacyExtStartFlowResponse,
  MODCAP_VERSION_HEADER,
} from '@modfactory/shared'

export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
    /** The server has no such route: it is older than this ModCap. */
    readonly routeMissing = false,
  ) {
    super(message)
  }
}

const version = () => browser.runtime.getManifest().version

export const normalizeServerUrl = (url: string) => {
  const trimmed = url.trim().replace(/\/+$/, '')
  return /^https?:\/\//i.test(trimmed) ? trimmed : `http://${trimmed}`
}

async function call<T>(
  serverUrl: string,
  path: string,
  init: { method?: string; body?: unknown; token?: string | null } = {},
): Promise<T> {
  let res: Response
  try {
    res = await fetch(`${serverUrl}${path}`, {
      method: init.method ?? (init.body === undefined ? 'GET' : 'POST'),
      headers: {
        'content-type': 'application/json',
        [MODCAP_VERSION_HEADER]: version(),
        ...(init.token ? { authorization: `Bearer ${init.token}` } : {}),
      },
      body: init.body === undefined ? undefined : JSON.stringify(init.body),
    })
  } catch {
    throw new ApiError(`Can't reach ModFactory at ${serverUrl}. Is the server running?`, 0)
  }
  const data = (await res.json().catch(() => ({}))) as { error?: unknown }
  if (!res.ok)
    // The server's own 404s say what wasn't found. A bare one means the route doesn't exist.
    throw new ApiError(
      errorMessage(data.error) ?? `Server returned ${res.status}`,
      res.status,
      res.status === 404 && !data.error,
    )
  return data as T
}

/** The server's error: a string, or a validation error whose issues carry the messages. */
function errorMessage(error: unknown): string | undefined {
  if (typeof error === 'string') return error
  const message = (error as { message?: unknown } | undefined)?.message
  if (typeof message !== 'string') return undefined
  try {
    const issues = JSON.parse(message) as { message?: string }[]
    return issues.map((i) => i.message).join(' ') || undefined
  } catch {
    return message
  }
}

/** A capture started on a server from before flows uses ModCap 0.2's routes. */
const capturePath = (capture: { id: string; legacy?: boolean }) =>
  `/api/ext/${capture.legacy || capture.id.startsWith('flw_') ? 'flows' : 'captures'}/${capture.id}`

type CaptureRef = { id: string; legacy?: boolean }

export const api = {
  link: (serverUrl: string, code: string) =>
    call<ExtLinkResponse>(serverUrl, '/api/ext/link', { body: { code, modcapVersion: version() } }),
  me: (serverUrl: string, token: string) =>
    call<Pick<ExtLinkResponse, 'participant' | 'project'>>(serverUrl, '/api/ext/me', { token }),
  /** The project's flows, to pick from. */
  flows: (serverUrl: string, token: string) =>
    call<ExtFlowsResponse>(serverUrl, '/api/ext/flows', { token }),
  /** This participant's open capture requests. */
  requests: (serverUrl: string, token: string) =>
    call<ExtRequestsResponse>(serverUrl, '/api/ext/requests', { token }),
  declineRequest: (serverUrl: string, token: string, requestId: string) =>
    call<{ ok: true }>(serverUrl, `/api/ext/requests/${requestId}/decline`, { token, body: {} }),
  /**
   * Start a capture. A server from before flows has no /captures: there it starts the old
   * way, named after the page, and the server files it under a flow of its own.
   */
  startCapture: async (
    serverUrl: string,
    token: string,
    body: ExtStartCaptureRequest,
    title?: string,
  ): Promise<ExtStartCaptureResponse & { legacy: boolean }> => {
    try {
      return {
        ...(await call<ExtStartCaptureResponse>(serverUrl, '/api/ext/captures', { token, body })),
        legacy: false,
      }
    } catch (err) {
      if (!(err instanceof ApiError && err.routeMissing)) throw err
      const { flowId } = await call<LegacyExtStartFlowResponse>(serverUrl, '/api/ext/flows', {
        token,
        body: { title: body.flowName ?? title, startUrl: body.startUrl, startedAt: body.startedAt },
      })
      return { captureId: flowId, flow: { id: flowId, name: body.flowName ?? '' }, legacy: true }
    }
  },
  appendEvents: (
    serverUrl: string,
    token: string,
    capture: CaptureRef,
    body: ExtAppendEventsRequest,
  ) =>
    call<{ ok: true; nextSeq: number }>(serverUrl, `${capturePath(capture)}/events`, {
      token,
      body,
    }),
  uploadAudio: (serverUrl: string, token: string, capture: CaptureRef, body: ExtAudioRequest) =>
    call<ExtAudioResponse>(serverUrl, `${capturePath(capture)}/audio`, { token, body }),
  transcribeTest: (serverUrl: string, token: string, wav: string) =>
    call<{ transcription: 'ok' | 'off'; text: string }>(serverUrl, '/api/ext/transcribe', {
      token,
      body: { wav },
    }),
  stopCapture: (
    serverUrl: string,
    token: string,
    capture: CaptureRef,
    body: ExtStopCaptureRequest,
  ) => call<{ ok: true }>(serverUrl, `${capturePath(capture)}/stop`, { token, body }),
}
