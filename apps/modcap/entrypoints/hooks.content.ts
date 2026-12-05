/**
 * Runs in the page's own JavaScript world, so it can see the app's fetch/XHR calls
 * and SPA navigations. It must never break the page: everything is wrapped, originals
 * are always called, and responses are cloned before reading.
 *
 * It stays cheap when ModCap isn't capturing: until the isolated script says whether
 * this tab is being captured, events are buffered briefly (so page-load requests are
 * not missed), then either flushed or dropped.
 */
import {
  FROM_ISOLATED,
  FROM_MAIN,
  type IsolatedToMain,
  MAX_BODY_CHARS,
  REDACTED_HEADERS,
} from '@/lib/bridge'
import type { TabEvent } from '@/lib/messages'

export default defineContentScript({
  matches: ['<all_urls>'],
  runAt: 'document_start',
  world: 'MAIN',
  main() {
    // May be injected again (on install or Start flow); patching fetch twice would double-record.
    const flagged = window as unknown as { __modcapHooks?: boolean }
    if (flagged.__modcapHooks) return
    flagged.__modcapHooks = true

    let mode: 'unknown' | 'on' | 'off' = 'unknown'
    let buffer: TabEvent[] = []
    const bufferUntil = Date.now() + 15_000

    const post = (event: TabEvent) =>
      window.postMessage({ source: FROM_MAIN, event }, location.origin)
    const emit = (event: TabEvent) => {
      try {
        if (mode === 'on') post(event)
        else if (mode === 'unknown' && Date.now() < bufferUntil && buffer.length < 200)
          buffer.push(event)
      } catch {
        /* never throw into the page */
      }
    }

    window.addEventListener('message', (e: MessageEvent<IsolatedToMain>) => {
      if (e.source !== window || e.data?.source !== FROM_ISOLATED) return
      mode = e.data.capturing ? 'on' : 'off'
      if (mode === 'on') for (const ev of buffer) post(ev)
      buffer = []
    })

    const active = () => mode === 'on' || (mode === 'unknown' && Date.now() < bufferUntil)

    /* ------------------------------ helpers ----------------------------- */

    const clip = (s: string | undefined) =>
      s === undefined
        ? { text: undefined, truncated: false }
        : s.length > MAX_BODY_CHARS
          ? { text: s.slice(0, MAX_BODY_CHARS), truncated: true }
          : { text: s, truncated: false }

    const isTextual = (contentType: string | null | undefined) =>
      !contentType || /json|text|xml|javascript|x-www-form-urlencoded|graphql/i.test(contentType)

    const headersToRecord = (
      h: Headers | Record<string, string> | [string, string][] | undefined | null,
    ) => {
      const out: Record<string, string> = {}
      try {
        if (!h) return out
        const entries =
          h instanceof Headers ? [...h.entries()] : Array.isArray(h) ? h : Object.entries(h)
        for (const [k, v] of entries)
          out[k.toLowerCase()] = REDACTED_HEADERS.has(k.toLowerCase()) ? '[redacted]' : String(v)
      } catch {
        /* ignore */
      }
      return out
    }

    const describeBody = (body: unknown): string | undefined => {
      if (body == null) return undefined
      if (typeof body === 'string') return body
      if (body instanceof URLSearchParams) return body.toString()
      if (typeof FormData !== 'undefined' && body instanceof FormData) {
        const parts: string[] = []
        body.forEach((v, k) => {
          parts.push(`${k}=${typeof v === 'string' ? v : `[file ${v.name}, ${v.size} bytes]`}`)
        })
        return parts.join('&')
      }
      if (body instanceof Blob) return `[binary ${body.size} bytes]`
      if (body instanceof ArrayBuffer || ArrayBuffer.isView(body))
        return `[binary ${(body as ArrayBuffer).byteLength} bytes]`
      return '[unreadable body]'
    }

    const absUrl = (u: string) => {
      try {
        return new URL(u, location.href).href
      } catch {
        return u
      }
    }

    /* ------------------------------- fetch ------------------------------ */

    const origFetch = window.fetch
    window.fetch = function modcapFetch(
      this: unknown,
      input: RequestInfo | URL,
      init?: RequestInit,
    ) {
      const p = origFetch.call(this, input, init)
      if (!active()) return p
      try {
        const started = Date.now()
        const perfStart = performance.now()
        const req = input instanceof Request ? input : null
        const method = (init?.method ?? req?.method ?? 'GET').toUpperCase()
        const url = absUrl(req ? req.url : String(input))
        const requestHeaders = headersToRecord(
          (init?.headers as Headers | undefined) ?? req?.headers,
        )
        const reqBodyPromise: Promise<string | undefined> =
          init?.body !== undefined
            ? Promise.resolve(describeBody(init.body))
            : req?.body
              ? req
                  .clone()
                  .text()
                  .catch(() => undefined)
              : Promise.resolve(undefined)

        p.then(
          async (res) => {
            try {
              const durationMs = Math.round(performance.now() - perfStart)
              const ct = res.headers.get('content-type')
              const resText = isTextual(ct)
                ? await res
                    .clone()
                    .text()
                    .catch(() => undefined)
                : `[binary ${ct}]`
              const reqBody = clip(await reqBodyPromise)
              const resBody = clip(resText)
              emit({
                type: 'network',
                initiator: 'fetch',
                method,
                requestUrl: url,
                url: location.href,
                status: res.status,
                durationMs,
                requestHeaders,
                requestBody: reqBody.text,
                responseHeaders: headersToRecord(res.headers),
                responseBody: resBody.text,
                truncated: reqBody.truncated || resBody.truncated,
                ts: started,
              })
            } catch {
              /* ignore */
            }
          },
          () => {
            emit({
              type: 'network',
              initiator: 'fetch',
              method,
              requestUrl: url,
              url: location.href,
              status: 0,
              durationMs: Math.round(performance.now() - perfStart),
              truncated: false,
              ts: started,
            })
          },
        )
      } catch {
        /* ignore */
      }
      return p
    } as typeof window.fetch

    /* -------------------------------- XHR ------------------------------- */

    type XhrMeta = {
      method: string
      url: string
      headers: Record<string, string>
      started: number
      perfStart: number
      body?: string
    }
    const meta = new WeakMap<XMLHttpRequest, XhrMeta>()
    const XHR = XMLHttpRequest.prototype
    const origOpen = XHR.open
    const origSend = XHR.send
    const origSetHeader = XHR.setRequestHeader

    XHR.open = function (
      this: XMLHttpRequest,
      method: string,
      url: string | URL,
      ...rest: unknown[]
    ) {
      try {
        meta.set(this, {
          method: String(method).toUpperCase(),
          url: absUrl(String(url)),
          headers: {},
          started: 0,
          perfStart: 0,
        })
      } catch {
        /* ignore */
      }
      return (origOpen as (...a: unknown[]) => void).call(this, method, url, ...rest)
    } as typeof XHR.open

    XHR.setRequestHeader = function (this: XMLHttpRequest, name: string, value: string) {
      try {
        const m = meta.get(this)
        if (m)
          m.headers[name.toLowerCase()] = REDACTED_HEADERS.has(name.toLowerCase())
            ? '[redacted]'
            : value
      } catch {
        /* ignore */
      }
      return origSetHeader.call(this, name, value)
    }

    XHR.send = function (this: XMLHttpRequest, body?: Document | XMLHttpRequestBodyInit | null) {
      try {
        const m = meta.get(this)
        if (m && active()) {
          m.started = Date.now()
          m.perfStart = performance.now()
          m.body = describeBody(body)
          this.addEventListener('loadend', () => {
            try {
              let resText: string | undefined
              if (this.responseType === '' || this.responseType === 'text')
                resText = this.responseText
              else if (this.responseType === 'json') resText = JSON.stringify(this.response)
              else resText = `[${this.responseType}]`
              const responseHeaders: Record<string, string> = {}
              for (const line of this.getAllResponseHeaders()
                .trim()
                .split(/[\r\n]+/)) {
                const i = line.indexOf(':')
                if (i > 0) {
                  const k = line.slice(0, i).trim().toLowerCase()
                  responseHeaders[k] = REDACTED_HEADERS.has(k)
                    ? '[redacted]'
                    : line.slice(i + 1).trim()
                }
              }
              const reqBody = clip(m.body)
              const resBody = clip(resText)
              emit({
                type: 'network',
                initiator: 'xhr',
                method: m.method,
                requestUrl: m.url,
                url: location.href,
                status: this.status,
                durationMs: Math.round(performance.now() - m.perfStart),
                requestHeaders: m.headers,
                requestBody: reqBody.text,
                responseHeaders,
                responseBody: resBody.text,
                truncated: reqBody.truncated || resBody.truncated,
                ts: m.started,
              })
            } catch {
              /* ignore */
            }
          })
        }
      } catch {
        /* ignore */
      }
      return origSend.call(this, body)
    }

    /* ---------------------------- navigation ---------------------------- */

    // A hash link fires both popstate and hashchange for the same URL: record it once.
    let lastNav = { url: '', ts: 0 }
    const nav = (kind: 'pushState' | 'replaceState' | 'popstate' | 'hashchange') => {
      const ts = Date.now()
      if (location.href === lastNav.url && ts - lastNav.ts < 100) return
      lastNav = { url: location.href, ts }
      emit({ type: 'navigation', kind, url: location.href, title: document.title, ts })
    }

    for (const fn of ['pushState', 'replaceState'] as const) {
      const orig = history[fn]
      history[fn] = function (this: History, ...args: Parameters<History['pushState']>) {
        const result = orig.apply(this, args)
        try {
          nav(fn)
        } catch {
          /* ignore */
        }
        return result
      }
    }
    window.addEventListener('popstate', () => nav('popstate'))
    window.addEventListener('hashchange', () => nav('hashchange'))
  },
})
