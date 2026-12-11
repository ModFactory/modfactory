/**
 * Speech to text on this computer, in a worker (transcribe.worker.ts). ModCap sends ModFactory
 * the words, never the voice.
 */
import TranscribeWorker from './transcribe.worker?worker'

export interface Segment {
  /** ms from the start of the clip */
  start: number
  end: number
  text: string
}

type Reply =
  | { id: number; segments: Segment[] }
  | { id: number; error: string }
  | { status: 'ready' }
  | { status: 'error'; error: string }

export function createTranscriber() {
  const worker = new TranscribeWorker()
  const waiting = new Map<number, { resolve: (s: Segment[]) => void; reject: (e: Error) => void }>()
  let next = 0
  let ready: { resolve: () => void; reject: (e: Error) => void } | null = null
  worker.onmessage = (e: MessageEvent<Reply>) => {
    const data = e.data
    if ('status' in data) {
      if (data.status === 'ready') ready?.resolve()
      else ready?.reject(new Error(data.error))
      ready = null
      return
    }
    const job = waiting.get(data.id)
    if (!job) return
    waiting.delete(data.id)
    if ('error' in data) job.reject(new Error(data.error))
    else job.resolve(data.segments)
  }
  worker.onerror = (e) => {
    const err = new Error(e.message || 'Speech recognition stopped')
    ready?.reject(err)
    for (const job of waiting.values()) job.reject(err)
    waiting.clear()
  }
  return {
    /** Load the speech model now, so the first clip doesn't wait for it. */
    load(): Promise<void> {
      return new Promise((resolve, reject) => {
        ready = { resolve, reject }
        worker.postMessage({ load: true })
      })
    },
    /** 16 kHz mono samples into timed segments. */
    transcribe(pcm: Float32Array): Promise<Segment[]> {
      const id = ++next
      return new Promise((resolve, reject) => {
        waiting.set(id, { resolve, reject })
        worker.postMessage({ id, pcm }, [pcm.buffer])
      })
    },
    dispose: () => worker.terminate(),
  }
}
