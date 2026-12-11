/**
 * Offscreen recorder: the only ModCap context that can hold the microphone during a capture.
 * The background starts and stops it. It cuts speech into clips at pauses, transcribes each
 * clip here with Whisper (in a worker), and sends the background only the words. The audio is
 * dropped as soon as it is transcribed: it is never sent or stored.
 */
import type { MicHealth, Narration, OffscreenRequest } from '@/lib/messages'
import { audioConstraints, pcmFrames, queryMicPermission, SAMPLE_RATE, Segmenter } from '@/lib/mic'
import { createTranscriber } from '@/lib/transcribe'

/** At Stop, how long to wait for the last clips to be written out. */
const FINISH_MS = 60_000

let stop: (() => Promise<void>) | null = null
let segmenter: Segmenter | null = null
let transcriber: ReturnType<typeof createTranscriber> | null = null
/** Clips being transcribed now. */
const pending = new Set<Promise<void>>()
let transcribed = 0
let failure: string | null = null
/** After Stop: lines written out from then on go back in the stop reply, not as messages. */
let collected: Narration[] | null = null

async function start(deviceId: string, captureStartedAt: number) {
  await end()
  let stream: MediaStream
  let usedDefault = false
  try {
    stream = await navigator.mediaDevices.getUserMedia(audioConstraints(deviceId))
  } catch (err) {
    // The chosen mic was unplugged: fall back to the system default.
    if (deviceId !== 'default' && (err as DOMException).name === 'OverconstrainedError') {
      stream = await navigator.mediaDevices.getUserMedia(audioConstraints('default'))
      usedDefault = true
    } else throw err
  }
  transcribed = 0
  failure = null
  const words = createTranscriber()
  transcriber = words
  // Load the model while the participant gets going, so the first clip doesn't wait.
  void words.load().catch((err) => {
    failure = err instanceof Error ? err.message : String(err)
  })
  const capturedAt = Date.now()
  segmenter = new Segmenter((pcm, startSample) => {
    const t = Math.max(
      0,
      Math.round(capturedAt + (startSample / SAMPLE_RATE) * 1000 - captureStartedAt),
    )
    const job = words
      .transcribe(pcm)
      .then((segments) => {
        transcribed++
        const lines: Narration[] = segments.map((s) => ({
          t: t + s.start,
          tEnd: t + s.end,
          text: s.text,
        }))
        if (!lines.length) return
        if (collected) collected.push(...lines)
        else void browser.runtime.sendMessage({ type: 'narration', lines }).catch(() => {})
      })
      .catch((err) => {
        failure = err instanceof Error ? err.message : String(err)
      })
    pending.add(job)
    void job.finally(() => pending.delete(job))
  })
  const seg = segmenter
  let frames = 0
  const stopFrames = await pcmFrames(stream, (frame) => {
    frames++
    seg.push(frame)
  })
  const track = stream.getAudioTracks()[0]
  // Tell the background how it's going, so the participant sees "hearing you" or a warning.
  const health = setInterval(() => {
    const stats = seg.stats()
    const report: MicHealth = {
      ...stats,
      frames,
      track: track?.readyState === 'live' ? (track.muted ? 'muted' : 'live') : 'ended',
      transcribing: pending.size,
      transcribed,
      failure,
    }
    void browser.runtime.sendMessage({ type: 'micHealth', health: report }).catch(() => {})
  }, 2000)
  stop = async () => {
    clearInterval(health)
    await stopFrames()
  }
  return { label: track?.label ?? null, usedDefault }
}

/** Stop listening, write out the last clips, and return what they said. */
async function end(): Promise<{ lines: Narration[]; transcribed: number; failure: string | null }> {
  collected = []
  segmenter?.flush()
  segmenter = null
  await stop?.()
  stop = null
  if (pending.size)
    await Promise.race([
      Promise.allSettled([...pending]),
      new Promise((r) => setTimeout(r, FINISH_MS)),
    ])
  const lines = collected
  collected = null
  transcriber?.dispose()
  transcriber = null
  return { lines, transcribed, failure }
}

browser.runtime.onMessage.addListener((msg: OffscreenRequest, _sender, sendResponse) => {
  if (msg?.target !== 'offscreen') return
  const run = async () => {
    if (msg.type === 'start') {
      try {
        return { ok: true, ...(await start(msg.deviceId, msg.captureStartedAt)) }
      } catch (err) {
        const e = err as DOMException
        return {
          ok: false,
          error: e.message || String(err),
          name: e.name,
          permission: await queryMicPermission(),
        }
      }
    }
    return { ok: true, ...(await end()) }
  }
  void run().then(sendResponse)
  return true
})
