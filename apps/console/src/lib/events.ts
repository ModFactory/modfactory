import {
  Camera,
  Flag,
  Globe,
  Keyboard,
  type LucideIcon,
  MessageSquareQuote,
  Mic,
  MousePointerClick,
  Navigation,
} from 'lucide-react'
import type { TimelineEvent } from './api.ts'

/** How each kind of capture event looks in a capture's event list and detail pane. */
export const EVENT_KIND: Record<string, { icon: LucideIcon; label: string }> = {
  click: { icon: MousePointerClick, label: 'Click' },
  input: { icon: Keyboard, label: 'Typing' },
  navigation: { icon: Navigation, label: 'Page' },
  network: { icon: Globe, label: 'API call' },
  transcript: { icon: MessageSquareQuote, label: 'Narration' },
  audio: { icon: Mic, label: 'Voice clip' },
  screenshot: { icon: Camera, label: 'Screenshot' },
  marker: { icon: Flag, label: 'Marker' },
}

export const eventKind = (type: string) => EVENT_KIND[type] ?? { icon: Flag, label: type }

/** The event list's filter pills: each turns a group of event types on or off. */
export const EVENT_GROUPS = {
  actions: { label: 'Actions', types: ['click', 'input', 'navigation', 'marker'] },
  network: { label: 'API calls', types: ['network'] },
  speech: { label: 'Narration', types: ['transcript'] },
  screens: { label: 'Screens', types: ['screenshot'] },
} as const satisfies Record<string, { label: string; types: string[] }>

export type EventGroup = keyof typeof EVENT_GROUPS

export const groupOf = (type: string) =>
  (Object.keys(EVENT_GROUPS) as EventGroup[]).find((g) =>
    (EVENT_GROUPS[g].types as readonly string[]).includes(type),
  )

export const str = (v: unknown) => (typeof v === 'string' ? v : v == null ? '' : String(v))

/** A URL's path and query, without the origin: what tells requests and pages apart. */
export function pathOf(url: string): string {
  try {
    const u = new URL(url)
    return `${u.pathname}${u.search}` || '/'
  } catch {
    return url
  }
}

/**
 * Voice clips stay out of the event list: the transcript lines are what's worth reading, and each
 * line plays its clip in the detail pane.
 */
export const inList = (e: TimelineEvent) => e.type !== 'audio'

export const isError = (e: TimelineEvent) => e.type === 'network' && Number(e.payload.status) >= 400
export const isSlow = (e: TimelineEvent) =>
  e.type === 'network' && Number(e.payload.durationMs) > 1000

/** Text color for a slow API call's duration. */
export const SLOW = 'text-orange-600 dark:text-orange-400'

/** Badge colors for an HTTP status: 2xx green, 3xx blue, 4xx amber, 5xx red, none grey. */
export function statusBadge(status: unknown): string {
  const n = Number(status)
  if (status == null || !n) return 'bg-panel-2 text-muted'
  if (n >= 500) return 'bg-red-500/15 text-red-700 dark:text-red-300'
  if (n >= 400) return 'bg-amber-500/15 text-amber-700 dark:text-amber-300'
  if (n >= 300) return 'bg-sky-500/15 text-sky-700 dark:text-sky-300'
  return 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
}

/** One line for the event list, plus a quieter second line. */
export function describe(e: TimelineEvent): { title: string; sub: string } {
  const p = e.payload
  switch (e.type) {
    case 'click':
      return { title: `Click ${quoted(p.text) || str(p.selector)}`, sub: pathOf(str(p.url)) }
    case 'input':
      return {
        title: `Typed in ${str(p.label) || str(p.selector)}`,
        sub: p.masked ? '••••••' : str(p.value),
      }
    case 'navigation':
      return { title: str(p.title) || 'Page', sub: pathOf(str(p.url)) }
    case 'network': {
      const bits = [
        p.status != null ? String(p.status) : 'no response',
        p.durationMs != null ? `${Math.round(Number(p.durationMs))}ms` : '',
      ]
      return {
        title: `${str(p.method)} ${pathOf(str(p.requestUrl))}`,
        sub: bits.filter(Boolean).join(' · '),
      }
    }
    case 'transcript':
      return { title: `“${str(p.text)}”`, sub: '' }
    case 'audio':
      return {
        title: 'Voice clip',
        sub: p.durationMs != null ? `${Math.round(Number(p.durationMs) / 1000)}s` : '',
      }
    case 'screenshot':
      return { title: 'Screenshot', sub: pathOf(str(p.url)) }
    default:
      return { title: str(p.label) || e.type, sub: '' }
  }
}

const quoted = (v: unknown) => (str(v).trim() ? `“${str(v).trim()}”` : '')
