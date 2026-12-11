/**
 * Talk to the ModCap extension from a console page, using the same page protocol
 * as the server's /connect page (see packages/shared/src/protocol.ts):
 *
 *  - put a <meta name="modfactory-config"> tag on the page (ModCap only answers pages
 *    that carry one),
 *  - ping until ModCap says hello (it's installed, which version),
 *  - ask it to connect; ModCap shows its own confirmation window before saving anything.
 */
import {
  CONNECT_META_NAME,
  type ConnectConfig,
  type MicStatus,
  PAGE_MSG,
  type PageMessage,
} from '@modfactory/shared'
import { useCallback, useEffect, useRef, useState } from 'react'

export interface ModcapPresence {
  detected: boolean
  version: string | null
  /** ModCap is linked to a server (this one or another): connecting replaces that link. */
  linked?: boolean
  /** Undefined: this ModCap predates voice capture. */
  mic?: MicStatus
  micLabel?: string | null
}

type ConnectResult = { ok: true; participantName?: string } | { ok: false; error: string }

const post = (
  type: typeof PAGE_MSG.ping | typeof PAGE_MSG.connect | typeof PAGE_MSG.openMicSetup,
) => window.postMessage({ source: 'modfactory-page', type }, location.origin)

export function useModcap(config: ConnectConfig) {
  const [presence, setPresence] = useState<ModcapPresence>({ detected: false, version: null })
  const pendingConnect = useRef<((r: ConnectResult) => void) | null>(null)
  const configJson = JSON.stringify(config)

  // Keep the meta tag in sync with the config (the connect link's code arrives mid-wizard).
  useEffect(() => {
    let meta = document.querySelector<HTMLMetaElement>(`meta[name="${CONNECT_META_NAME}"]`)
    if (!meta) {
      meta = document.createElement('meta')
      meta.name = CONNECT_META_NAME
      document.head.append(meta)
    }
    meta.content = configJson
  }, [configJson])

  useEffect(() => () => document.querySelector(`meta[name="${CONNECT_META_NAME}"]`)?.remove(), [])

  useEffect(() => {
    const onMessage = (e: MessageEvent<PageMessage>) => {
      if (e.source !== window || e.data?.source !== 'modcap') return
      if (e.data.type === PAGE_MSG.hello) {
        const { version, linked, mic, micLabel } = e.data
        setPresence((p) =>
          p.detected &&
          p.version === version &&
          p.linked === linked &&
          p.mic === mic &&
          p.micLabel === micLabel
            ? p
            : { detected: true, version, linked, mic, micLabel },
        )
      }
      if (e.data.type === PAGE_MSG.connectResult) {
        const { ok, error, participantName } = e.data
        pendingConnect.current?.(
          ok ? { ok, participantName } : { ok, error: error ?? 'Not connected.' },
        )
        pendingConnect.current = null
      }
    }
    window.addEventListener('message', onMessage)
    // Keep pinging: the user may install ModCap while this page is open, and ModCap
    // injects itself into open tabs on install. Also picks up version changes.
    post(PAGE_MSG.ping)
    const timer = setInterval(() => post(PAGE_MSG.ping), 1000)
    return () => {
      window.removeEventListener('message', onMessage)
      clearInterval(timer)
    }
  }, [])

  const connect = useCallback(
    () =>
      new Promise<ConnectResult>((resolve) => {
        pendingConnect.current = resolve
        post(PAGE_MSG.connect)
      }),
    [],
  )

  /** ModCap opens its microphone setup window (Chrome only lets its own page ask for the mic). */
  const openMicSetup = useCallback(() => post(PAGE_MSG.openMicSetup), [])

  return { ...presence, connect, openMicSetup }
}

/** Compare dotted versions: negative if a < b. */
export function compareVersions(a: string, b: string): number {
  const pa = a.split('.').map(Number)
  const pb = b.split('.').map(Number)
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] ?? 0) - (pb[i] ?? 0)
    if (d) return d
  }
  return 0
}

/** ModCap is a Chrome (MV3) extension: Chrome, Edge, Brave, Arc... all fine. */
export const isChromium = () =>
  typeof navigator !== 'undefined' && /Chrome\/|Chromium\//.test(navigator.userAgent)
