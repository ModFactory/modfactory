/**
 * A local capture as a folder: index.html (a static viewer), capture.json (every event, with
 * what the participant said as transcript lines, for scripts and AI tools), capture.js (the
 * same data for the viewer: a page opened from disk cannot fetch JSON) and screenshots/*.png.
 */
import type { LocalCapture, LocalEvent } from './localStore'

/** What capture.json holds. `format` and `version` let tools tell it apart from other JSON. */
export interface CaptureFile {
  format: 'modcap.capture'
  version: 1
  id: string
  name: string | null
  startedAt: string
  endedAt: string | null
  durationMs: number | null
  startUrl: string | null
  startTitle: string | null
  modcapVersion: string
  eventCount: number
  events: (LocalEvent & { seq: number })[]
}

export interface ExportFile {
  path: string
  data: Blob | string
}

const two = (n: number) => String(n).padStart(2, '0')

/** "2026-12-11 10.32 Add player": sorts by date, and is safe on macOS, Windows and Linux. */
export function folderName(capture: Pick<LocalCapture, 'startedAt' | 'name' | 'startTitle'>) {
  const d = new Date(capture.startedAt)
  const stamp = `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())} ${two(d.getHours())}.${two(d.getMinutes())}`
  const label = [...(capture.name || capture.startTitle || 'Capture')]
    // Control characters, and what Windows forbids in a file name.
    .map((c) => (c.charCodeAt(0) < 32 || '\\/:*?"<>|'.includes(c) ? ' ' : c))
    .join('')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/[. ]+$/, '')
    .slice(0, 80)
    .trim()
  return `${stamp} ${label || 'Capture'}`
}

const escapeHtml = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`)

/**
 * Every file of the folder. `viewer` is lib/viewer.html: passed in, so this runs in Node
 * tests too.
 */
export function buildExport(
  capture: LocalCapture,
  events: { seq: number; event: LocalEvent }[],
  files: { path: string; data: Blob }[],
  viewer: string,
): ExportFile[] {
  const sorted = [...events].sort((a, b) => a.seq - b.seq)
  const data: CaptureFile = {
    format: 'modcap.capture',
    version: 1,
    id: capture.id,
    name: capture.name,
    startedAt: new Date(capture.startedAt).toISOString(),
    endedAt: capture.endedAt ? new Date(capture.endedAt).toISOString() : null,
    durationMs: capture.endedAt ? capture.endedAt - capture.startedAt : null,
    startUrl: capture.startUrl,
    startTitle: capture.startTitle,
    modcapVersion: capture.modcapVersion,
    eventCount: sorted.length,
    events: sorted.map(({ seq, event }) => ({ seq, ...event })),
  }
  const title = capture.name || capture.startTitle || 'Capture'
  const html = viewer.replace(
    '<title>ModCap capture</title>',
    `<title>${escapeHtml(title)} · ModCap</title>`,
  )
  // Files no event points to (a screenshot whose event never got stored) are left out.
  const used = new Set(data.events.map((e) => e.file).filter(Boolean))
  return [
    { path: 'index.html', data: html },
    { path: 'capture.json', data: `${JSON.stringify(data, null, 2)}\n` },
    { path: 'capture.js', data: `window.MODCAP_CAPTURE = ${JSON.stringify(data)};\n` },
    ...files.filter((f) => used.has(f.path)),
  ]
}

/** Just the File System Access calls ModCap uses, so Node tests can pass a stand-in. */
export interface DirectoryLike {
  name: string
  getDirectoryHandle(name: string, options?: { create?: boolean }): Promise<DirectoryLike>
  getFileHandle(
    name: string,
    options?: { create?: boolean },
  ): Promise<{ createWritable(): Promise<WritableLike> }>
}
interface WritableLike {
  write(data: Blob | string): Promise<void>
  close(): Promise<void>
}

/** A name in `parent` not taken yet: "name", else "name (2)", "name (3)"… */
async function freeName(parent: DirectoryLike, name: string) {
  for (let n = 1; n < 100; n++) {
    const candidate = n === 1 ? name : `${name} (${n})`
    try {
      await parent.getDirectoryHandle(candidate)
    } catch {
      return candidate
    }
  }
  return `${name} ${Date.now()}`
}

/**
 * Write the files into a new folder inside `parent`. Returns the new folder's name.
 * Never overwrites: a folder with the same name gets a number.
 */
export async function writeExport(
  parent: DirectoryLike,
  name: string,
  files: ExportFile[],
  onProgress?: (written: number, total: number) => void,
): Promise<string> {
  const folder = await freeName(parent, name)
  const root = await parent.getDirectoryHandle(folder, { create: true })
  const dirs = new Map<string, DirectoryLike>([['', root]])
  let written = 0
  for (const file of files) {
    const parts = file.path.split('/')
    const base = parts.pop() as string
    let dir = root
    let at = ''
    for (const part of parts) {
      at = at ? `${at}/${part}` : part
      let next = dirs.get(at)
      if (!next) {
        next = await dir.getDirectoryHandle(part, { create: true })
        dirs.set(at, next)
      }
      dir = next
    }
    const handle = await dir.getFileHandle(base, { create: true })
    const out = await handle.createWritable()
    await out.write(file.data)
    await out.close()
    onProgress?.(++written, files.length)
  }
  return folder
}
