const rtf = new Intl.RelativeTimeFormat('en', { numeric: 'auto' })

export function timeAgo(iso: string | null | undefined): string {
  if (!iso) return '—'
  const diff = (new Date(iso).getTime() - Date.now()) / 1000
  const abs = Math.abs(diff)
  if (abs < 45) return 'just now'
  if (abs < 3600) return rtf.format(Math.round(diff / 60), 'minute')
  if (abs < 86400) return rtf.format(Math.round(diff / 3600), 'hour')
  if (abs < 86400 * 30) return rtf.format(Math.round(diff / 86400), 'day')
  return new Date(iso).toLocaleDateString()
}

/** "in 5 days", "in 3 hours": how long until a time in the future. */
export function timeUntil(iso: string | null | undefined): string {
  if (!iso) return '—'
  const diff = (new Date(iso).getTime() - Date.now()) / 1000
  if (diff <= 0) return 'now'
  if (diff < 3600) return rtf.format(Math.max(1, Math.round(diff / 60)), 'minute')
  if (diff < 86400) return rtf.format(Math.round(diff / 3600), 'hour')
  return rtf.format(Math.round(diff / 86400), 'day')
}

export function dateTime(iso: string | null | undefined): string {
  if (!iso) return '—'
  const d = new Date(iso)
  return `${d.toLocaleDateString(undefined, { year: 'numeric', month: '2-digit', day: '2-digit' })} ${d.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })}`
}

/** ms since the capture started → m:ss.s */
export function offset(ms: number): string {
  const s = ms / 1000
  const m = Math.floor(s / 60)
  return `${m}:${(s - m * 60).toFixed(1).padStart(4, '0')}`
}

export function duration(start: string, end: string | null): string {
  if (!end) return '—'
  const s = Math.round((new Date(end).getTime() - new Date(start).getTime()) / 1000)
  return s < 60 ? `${s}s` : `${Math.floor(s / 60)}m ${s % 60}s`
}

/** An AI counts as connected if it called ModFactory in the last few minutes. */
export const isRecent = (iso: string | null | undefined, minutes = 5) =>
  !!iso && Date.now() - Date.parse(iso) < minutes * 60_000

/** "claude-code 2.3.1" → "Claude Code 2.3.1" for the common clients. */
export function clientLabel(client: string | null | undefined): string | null {
  if (!client) return null
  const known: Record<string, string> = {
    'claude-code': 'Claude Code',
    'claude-ai': 'Claude',
    'claude-desktop': 'Claude Desktop',
    'codex-mcp-client': 'Codex',
    codex: 'Codex',
    'Visual Studio Code': 'VS Code',
    cursor: 'Cursor',
  }
  const [name = '', ...rest] = client.split(' ')
  return [known[name] ?? name, ...rest].join(' ')
}
