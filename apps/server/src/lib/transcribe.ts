/**
 * Local speech-to-text for participant narration.
 *
 * Runs an open Whisper model on this server's CPU (transformers.js + ONNX Runtime). Audio
 * never leaves the server and there's no API key: same promise as the rest of ModFactory.
 * The model downloads once, on first use, into <dataDir>/models.
 *
 *   MODFACTORY_TRANSCRIBE=0              turn it off (audio is still stored)
 *   MODFACTORY_WHISPER_MODEL=<hf id>     e.g. onnx-community/whisper-small.en for accuracy,
 *                                        onnx-community/whisper-base for non-English speech
 */
import path from 'node:path'
import { config } from '../config.ts'

export const SAMPLE_RATE = 16_000
export const WHISPER_MODEL =
  process.env.MODFACTORY_WHISPER_MODEL ?? 'onnx-community/whisper-base.en'
const ENABLED = process.env.MODFACTORY_TRANSCRIBE !== '0'

export interface Segment {
  /** ms from the start of the clip */
  start: number
  end: number
  text: string
}

export type TranscriberStatus = 'off' | 'idle' | 'loading' | 'ready' | 'error'

type Recognizer = (
  audio: Float32Array,
  opts: Record<string, unknown>,
) => Promise<{ text: string; chunks?: { timestamp: [number, number | null]; text: string }[] }>

let status: TranscriberStatus = ENABLED ? 'idle' : 'off'
let lastError: string | null = null
let loading: Promise<Recognizer | null> | null = null
/** Tests swap in a fake. */
let override: ((pcm: Float32Array) => Promise<Segment[]>) | null = null

export function transcriberStatus() {
  return { status: override ? 'ready' : status, model: WHISPER_MODEL, error: lastError }
}

export function setTranscriberForTests(fn: ((pcm: Float32Array) => Promise<Segment[]>) | null) {
  override = fn
}

/** Load the model (downloading it the first time). Safe to call repeatedly. */
export function warmUp(): Promise<Recognizer | null> {
  if (!ENABLED) return Promise.resolve(null)
  loading ??= (async () => {
    status = 'loading'
    try {
      const { pipeline, env } = await import('@huggingface/transformers')
      env.cacheDir = path.join(config.dataDir, 'models')
      const asr = await pipeline('automatic-speech-recognition', WHISPER_MODEL, { dtype: 'q8' })
      status = 'ready'
      lastError = null
      return asr as unknown as Recognizer
    } catch (err) {
      status = 'error'
      lastError = err instanceof Error ? err.message : String(err)
      console.warn(`[modfactory] transcription unavailable: ${lastError}`)
      loading = null // try again next time
      return null
    }
  })()
  return loading
}

/** One clip at a time: transcription is CPU-heavy, and order doesn't matter. */
let chain: Promise<unknown> = Promise.resolve()

/** Transcribe 16 kHz mono PCM. Returns null when transcription is off or unavailable. */
export function transcribe(pcm: Float32Array): Promise<Segment[] | null> {
  if (override) return override(pcm)
  const run = chain.then(async () => {
    const asr = await warmUp()
    if (!asr) return null
    const durationMs = Math.round((pcm.length / SAMPLE_RATE) * 1000)
    const out = await asr(pcm, { return_timestamps: true, chunk_length_s: 30 })
    const chunks = out.chunks?.length
      ? out.chunks
      : [{ timestamp: [0, null] as [number, null], text: out.text }]
    return chunks
      .map((c) => ({
        start: Math.round(c.timestamp[0] * 1000),
        end: Math.min(durationMs, Math.round((c.timestamp[1] ?? durationMs / 1000) * 1000)),
        text: cleanText(c.text),
      }))
      .filter((s) => s.text)
  })
  chain = run.catch(() => {})
  return run
}

/** Whisper writes "[BLANK_AUDIO]", "(music)" and the like for non-speech. Drop them. */
function cleanText(text: string) {
  return text
    .replace(/\[[^\]]*\]|\([^)]*\)/g, '')
    .replace(/\s+/g, ' ')
    .trim()
}

/** Decode a 16-bit PCM WAV (what ModCap sends) to mono Float32 samples at 16 kHz. */
export function decodeWav(buf: Buffer): { pcm: Float32Array; sampleRate: number } {
  if (buf.toString('ascii', 0, 4) !== 'RIFF' || buf.toString('ascii', 8, 12) !== 'WAVE')
    throw new Error('Not a WAV file')
  let off = 12
  let channels = 1
  let sampleRate = SAMPLE_RATE
  let bits = 16
  while (off + 8 <= buf.length) {
    const id = buf.toString('ascii', off, off + 4)
    const size = buf.readUInt32LE(off + 4)
    if (id === 'fmt ') {
      channels = buf.readUInt16LE(off + 10)
      sampleRate = buf.readUInt32LE(off + 12)
      bits = buf.readUInt16LE(off + 22)
    }
    if (id === 'data') {
      if (bits !== 16) throw new Error('Only 16-bit WAV is supported')
      const data = buf.subarray(off + 8, Math.min(buf.length, off + 8 + size))
      const frames = Math.floor(data.length / 2 / channels)
      const pcm = new Float32Array(frames)
      for (let i = 0; i < frames; i++) pcm[i] = data.readInt16LE(i * 2 * channels) / 32768
      return { pcm, sampleRate }
    }
    off += 8 + size + (size % 2)
  }
  throw new Error('WAV has no data')
}
