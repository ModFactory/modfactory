/**
 * Captures saved on this computer, kept in IndexedDB until the participant writes them to a
 * folder. The service worker records into it; the Save page reads it. Both run on the
 * extension's origin, so they see the same database.
 */
import type { CaptureEvent } from '@modfactory/shared'

type DistributiveOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never

/**
 * An event of a local capture. Screenshots are files next to the JSON: `file` is their path in
 * the saved folder, in place of the server's blob id or data URL.
 */
export type LocalEvent = DistributiveOmit<CaptureEvent, 'blobId' | 'dataUrl'> & { file?: string }

export interface LocalCapture {
  id: string
  /** What the participant called it, if anything. */
  name: string | null
  startedAt: number
  endedAt: number | null
  startUrl: string | null
  startTitle: string | null
  eventCount: number
  modcapVersion: string
}

const DB = 'modcap-local'
const CAPTURES = 'captures'
const EVENTS = 'events'
const FILES = 'files'
const SETTINGS = 'settings'

let opening: Promise<IDBDatabase> | null = null

function open(): Promise<IDBDatabase> {
  opening ??= new Promise<IDBDatabase>((resolve, reject) => {
    const req = indexedDB.open(DB, 1)
    req.onupgradeneeded = () => {
      const db = req.result
      db.createObjectStore(CAPTURES, { keyPath: 'id' })
      db.createObjectStore(EVENTS, { keyPath: ['captureId', 'seq'] })
      db.createObjectStore(FILES, { keyPath: ['captureId', 'path'] })
      db.createObjectStore(SETTINGS)
    }
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error)
  }).catch((err) => {
    opening = null
    throw err
  })
  return opening
}

const done = (tx: IDBTransaction) =>
  new Promise<void>((resolve, reject) => {
    tx.oncomplete = () => resolve()
    tx.onerror = () => reject(tx.error)
    tx.onabort = () => reject(tx.error ?? new Error('Saving to this computer was cancelled.'))
  })

const result = <T>(req: IDBRequest<T>) =>
  new Promise<T>((resolve, reject) => {
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error)
  })

/** Every key of one capture in a store keyed [captureId, …]. */
const ofCapture = (captureId: string) => IDBKeyRange.bound([captureId], [captureId, []])

export async function putCapture(capture: LocalCapture) {
  const tx = (await open()).transaction(CAPTURES, 'readwrite')
  tx.objectStore(CAPTURES).put(capture)
  await done(tx)
}

export async function getLocalCapture(id: string): Promise<LocalCapture | null> {
  const tx = (await open()).transaction(CAPTURES)
  return ((await result(tx.objectStore(CAPTURES).get(id))) as LocalCapture | undefined) ?? null
}

/** Finished captures not yet written to a folder, newest first. */
export async function unsavedCaptures(): Promise<LocalCapture[]> {
  const tx = (await open()).transaction(CAPTURES)
  const all = (await result(tx.objectStore(CAPTURES).getAll())) as LocalCapture[]
  return all.filter((c) => c.endedAt !== null).sort((a, b) => b.startedAt - a.startedAt)
}

/** Store a batch of events, with the files they point to, in one transaction. */
export async function putEvents(
  captureId: string,
  events: { seq: number; event: LocalEvent }[],
  files: { path: string; data: Blob }[],
) {
  const tx = (await open()).transaction([EVENTS, FILES], 'readwrite')
  for (const { seq, event } of events) tx.objectStore(EVENTS).put({ captureId, seq, event })
  for (const { path, data } of files) tx.objectStore(FILES).put({ captureId, path, data })
  await done(tx)
}

export async function getEvents(captureId: string): Promise<{ seq: number; event: LocalEvent }[]> {
  const tx = (await open()).transaction(EVENTS)
  const rows = (await result(tx.objectStore(EVENTS).getAll(ofCapture(captureId)))) as {
    seq: number
    event: LocalEvent
  }[]
  return rows.map(({ seq, event }) => ({ seq, event }))
}

export async function getFiles(captureId: string): Promise<{ path: string; data: Blob }[]> {
  const tx = (await open()).transaction(FILES)
  const rows = (await result(tx.objectStore(FILES).getAll(ofCapture(captureId)))) as {
    path: string
    data: Blob
  }[]
  return rows.map(({ path, data }) => ({ path, data }))
}

/** Forget a capture: after it is written to a folder, or when the participant discards it. */
export async function deleteLocalCapture(captureId: string) {
  const tx = (await open()).transaction([CAPTURES, EVENTS, FILES], 'readwrite')
  tx.objectStore(CAPTURES).delete(captureId)
  tx.objectStore(EVENTS).delete(ofCapture(captureId))
  tx.objectStore(FILES).delete(ofCapture(captureId))
  await done(tx)
}

/** Small values for extension pages, such as the folder recordings were saved to last. */
export async function getSetting<T>(key: string): Promise<T | undefined> {
  const tx = (await open()).transaction(SETTINGS)
  return (await result(tx.objectStore(SETTINGS).get(key))) as T | undefined
}

export async function setSetting(key: string, value: unknown) {
  const tx = (await open()).transaction(SETTINGS, 'readwrite')
  tx.objectStore(SETTINGS).put(value, key)
  await done(tx)
}

/** A data: URL (a screenshot from captureVisibleTab) as a Blob, without fetch. */
export function dataUrlToBlob(dataUrl: string): Blob {
  const comma = dataUrl.indexOf(',')
  const mime = /^data:([^;,]+)/.exec(dataUrl)?.[1] ?? 'application/octet-stream'
  return new Blob([base64Bytes(dataUrl.slice(comma + 1))], { type: mime })
}

export function base64Bytes(b64: string): Uint8Array<ArrayBuffer> {
  const bin = atob(b64)
  const bytes = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i)
  return bytes
}
