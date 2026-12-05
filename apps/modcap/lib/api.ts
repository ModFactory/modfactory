import {
  type ExtAppendEventsRequest,
  type ExtAudioRequest,
  type ExtAudioResponse,
  type ExtLinkResponse,
  type ExtStartFlowRequest,
  type ExtStartFlowResponse,
  type ExtStopFlowRequest,
  MODCAP_VERSION_HEADER,
} from '@modfactory/shared'

export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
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
  const data = (await res.json().catch(() => ({}))) as { error?: string }
  if (!res.ok) throw new ApiError(data.error ?? `Server returned ${res.status}`, res.status)
  return data as T
}

export const api = {
  link: (serverUrl: string, code: string) =>
    call<ExtLinkResponse>(serverUrl, '/api/ext/link', { body: { code, modcapVersion: version() } }),
  me: (serverUrl: string, token: string) =>
    call<Pick<ExtLinkResponse, 'participant' | 'project'>>(serverUrl, '/api/ext/me', { token }),
  startFlow: (serverUrl: string, token: string, body: ExtStartFlowRequest) =>
    call<ExtStartFlowResponse>(serverUrl, '/api/ext/flows', { token, body }),
  appendEvents: (serverUrl: string, token: string, flowId: string, body: ExtAppendEventsRequest) =>
    call<{ ok: true; nextSeq: number }>(serverUrl, `/api/ext/flows/${flowId}/events`, {
      token,
      body,
    }),
  uploadAudio: (serverUrl: string, token: string, flowId: string, body: ExtAudioRequest) =>
    call<ExtAudioResponse>(serverUrl, `/api/ext/flows/${flowId}/audio`, { token, body }),
  transcribeTest: (serverUrl: string, token: string, wav: string) =>
    call<{ transcription: 'ok' | 'off'; text: string }>(serverUrl, '/api/ext/transcribe', {
      token,
      body: { wav },
    }),
  stopFlow: (serverUrl: string, token: string, flowId: string, body: ExtStopFlowRequest) =>
    call<{ ok: true }>(serverUrl, `/api/ext/flows/${flowId}/stop`, { token, body }),
}
