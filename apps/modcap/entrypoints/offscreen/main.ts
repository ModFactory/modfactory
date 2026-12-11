/**
 * Offscreen recorder: the only ModCap context that can hold the microphone during a capture.
 * The background starts and stops it; it cuts narration into clips and sends each one back.
 */
import type { MicHealth, OffscreenRequest } from '@/lib/messages'
import {
  audioConstraints,
  type Clip,
  encodeWav,
  pcmFrames,
  queryMicPermission,
  SAMPLE_RATE,
  Segmenter,
} from '@/lib/mic'

let stop: (() => Promise<void>) | null = null
let segmenter: Segmenter | null = null
/** Clips cut on stop are returned to the caller instead of sent. */
let finalClips: Clip[] | null = null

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
  const capturedAt = Date.now()
  segmenter = new Segmenter((pcm, startSample) => {
    const clip: Clip = {
      t: Math.max(
        0,
        Math.round(capturedAt + (startSample / SAMPLE_RATE) * 1000 - captureStartedAt),
      ),
      durationMs: Math.round((pcm.length / SAMPLE_RATE) * 1000),
      wav: encodeWav(pcm),
    }
    if (finalClips) finalClips.push(clip)
    else void browser.runtime.sendMessage({ type: 'audioClip', clip }).catch(() => {})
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
    }
    void browser.runtime.sendMessage({ type: 'micHealth', health: report }).catch(() => {})
  }, 2000)
  stop = async () => {
    clearInterval(health)
    await stopFrames()
  }
  return { label: track?.label ?? null, usedDefault }
}

async function end(): Promise<Clip[]> {
  finalClips = []
  segmenter?.flush()
  const clips = finalClips
  finalClips = null
  segmenter = null
  await stop?.()
  stop = null
  return clips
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
    return { ok: true, clips: await end() }
  }
  void run().then(sendResponse)
  return true
})
