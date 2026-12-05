/** window.postMessage bridge between the main-world hook script and the isolated content script. */
import type { TabEvent } from './messages'

export const FROM_MAIN = 'modcap-main'
export const FROM_ISOLATED = 'modcap-isolated'

export type MainToIsolated = { source: typeof FROM_MAIN; event: TabEvent }
export type IsolatedToMain = { source: typeof FROM_ISOLATED; capturing: boolean }

export const MAX_BODY_CHARS = 64 * 1024

/** Header values never worth capturing. Names are lowercase. */
export const REDACTED_HEADERS = new Set([
  'authorization',
  'cookie',
  'set-cookie',
  'x-api-key',
  'proxy-authorization',
])
