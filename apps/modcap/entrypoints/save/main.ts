/**
 * Writes a recording saved on this computer to a folder the participant picks. Opened by the
 * background when a local capture stops, and from the popup's "Not saved yet" list. Writing
 * files takes a click in a page of ours, so this cannot happen in the background.
 */
import '@/lib/ui.css'
import { buildExport, folderName, writeExport } from '@/lib/localExport'
import {
  deleteLocalCapture,
  getEvents,
  getFiles,
  getLocalCapture,
  getSetting,
  type LocalCapture,
  setSetting,
} from '@/lib/localStore'
import viewer from '@/lib/viewer.html?raw'

/** File System Access calls Chrome has and TypeScript's DOM types don't (yet). */
type Mode = { mode: 'readwrite' }
interface Picker {
  showDirectoryPicker(options?: {
    id?: string
    mode?: 'readwrite'
    startIn?: 'downloads' | 'documents' | 'desktop' | FileSystemHandle
  }): Promise<FileSystemDirectoryHandle>
}
interface Permissions {
  queryPermission(d: Mode): Promise<PermissionState>
  requestPermission(d: Mode): Promise<PermissionState>
}

const FOLDER_KEY = 'saveFolder'
const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T
const captureId = new URLSearchParams(location.search).get('id') ?? ''

const showError = (message: string | null) => {
  $('error').hidden = !message
  $('error').textContent = message ?? ''
}

function duration(ms: number) {
  const s = Math.round(ms / 1000)
  return s < 60 ? `${s}s` : `${Math.floor(s / 60)}m ${String(s % 60).padStart(2, '0')}s`
}

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`

let capture: LocalCapture | null = null
let folder: FileSystemDirectoryHandle | undefined

async function main() {
  capture = await getLocalCapture(captureId)
  if (!capture) {
    $('missing').hidden = false
    return
  }
  const events = await getEvents(captureId)
  const count = (type: string) => events.filter((e) => e.event.type === type).length
  $('name').textContent = capture.name || capture.startTitle || 'Recording'
  $('when').textContent = `${new Date(capture.startedAt).toLocaleString(undefined, {
    dateStyle: 'medium',
    timeStyle: 'short',
  })}${capture.endedAt ? ` · ${duration(capture.endedAt - capture.startedAt)}` : ''}`
  $('counts').textContent = [
    plural(events.length, 'event'),
    plural(count('screenshot'), 'screenshot'),
    ...(count('transcript') ? [`${plural(count('transcript'), 'line')} said`] : []),
  ].join(' · ')
  document.title = `Save ${$('name').textContent} · ModCap`

  folder = await getSetting<FileSystemDirectoryHandle>(FOLDER_KEY)
  showFolder()
  $('body').hidden = false
}

function showFolder() {
  $('save').textContent = folder ? `Save in “${folder.name}”` : 'Choose a folder and save'
  $('other').hidden = !folder
  $('folder-note').textContent = folder
    ? `It goes in a new folder inside “${folder.name}”, where you saved last time.`
    : 'Pick or make a folder for your recordings, such as a ModCap folder in Downloads.'
}

async function pick(): Promise<FileSystemDirectoryHandle | null> {
  try {
    return await (window as unknown as Picker).showDirectoryPicker({
      id: 'modcap-recordings',
      mode: 'readwrite',
      startIn: folder ?? 'downloads',
    })
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') return null
    throw err
  }
}

/** Chrome forgets write access between visits: ask again (this needs the click we're in). */
async function writable(dir: FileSystemDirectoryHandle) {
  const handle = dir as unknown as Permissions
  const mode: Mode = { mode: 'readwrite' }
  if ((await handle.queryPermission(mode)) === 'granted') return true
  return (await handle.requestPermission(mode)) === 'granted'
}

async function save(choose: boolean) {
  if (!capture) return
  showError(null)
  const buttons = [$<HTMLButtonElement>('save'), $<HTMLButtonElement>('other')]
  for (const b of buttons) b.disabled = true
  try {
    let dir = choose || !folder ? await pick() : folder
    if (!dir) return
    if (!(await writable(dir))) {
      // Remembered folder no longer allowed (or moved): pick one.
      dir = await pick()
      if (!dir || !(await writable(dir))) {
        showError(
          'ModCap needs permission to save in that folder. Try again, or choose another folder.',
        )
        return
      }
    }
    folder = dir
    await setSetting(FOLDER_KEY, dir)

    const [events, files] = await Promise.all([getEvents(captureId), getFiles(captureId)])
    $('progress').hidden = false
    const out = buildExport(capture, events, files, viewer)
    const name = await writeExport(dir, folderName(capture), out, (n, total) => {
      $('progress').textContent = `Saving… ${n} of ${total} files`
    })
    $('progress').hidden = true
    await deleteLocalCapture(captureId)
    $('choose').hidden = true
    $('discard').hidden = true
    $('done').hidden = false
    $('done-text').textContent =
      `In “${dir.name}”, open the folder “${name}” and double-click index.html to view it.`
  } catch (err) {
    $('progress').hidden = true
    showError(
      `Could not save: ${err instanceof Error ? err.message : String(err)}. The recording is still in ModCap: try again, or choose another folder.`,
    )
  } finally {
    for (const b of buttons) b.disabled = false
    showFolder()
  }
}

$('save').addEventListener('click', () => void save(false))
$('other').addEventListener('click', () => void save(true))
$('close').addEventListener('click', () => window.close())
$('discard').addEventListener('click', async () => {
  if (!confirm('Discard this recording? It is not saved anywhere else, so it will be gone.')) return
  await deleteLocalCapture(captureId)
  window.close()
})

void main().catch((err) => showError(err instanceof Error ? err.message : String(err)))
