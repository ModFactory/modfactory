/**
 * Whisper in a worker, so recording (or the mic test) stays responsive while it transcribes.
 * The model and ONNX Runtime ship inside ModCap: nothing is downloaded, and audio never leaves
 * this computer. Only the words do.
 * Messages in: { load: true } to get the model ready, or { id, pcm } (16 kHz mono samples).
 * Out: { id, segments } or { id, error }, and { status: 'ready' } or { status: 'error', error }.
 */
import { env, pipeline } from '@huggingface/transformers'
// The build copies it into the extension; ONNX Runtime would otherwise look on a CDN.
import ortWasm from 'onnxruntime-web/ort-wasm-simd-threaded.wasm?url'

/** In step with scripts/fetch-model.mjs. */
const MODEL = 'onnx-community/whisper-base.en'
const SAMPLE_RATE = 16_000

env.allowRemoteModels = false
env.allowLocalModels = true
env.localModelPath = new URL('/models/', self.location.origin).href
// The files are already in the extension: copying them into Cache Storage would double them.
env.useBrowserCache = false
const wasm = env.backends.onnx.wasm
if (wasm) {
  // Threads need a cross-origin isolated page. One keeps up with speech: a 5 s clip takes ~1 s.
  wasm.numThreads = 1
  wasm.wasmPaths = { wasm: ortWasm }
}

type Recognizer = (
  audio: Float32Array,
  opts: Record<string, unknown>,
) => Promise<{ text: string; chunks?: { timestamp: [number, number | null]; text: string }[] }>

let loading: Promise<Recognizer> | null = null
function recognizer() {
  loading ??= (async () => {
    const asr = await pipeline('automatic-speech-recognition', MODEL, {
      dtype: 'q8',
      device: 'wasm',
    })
    postMessage({ status: 'ready' })
    return asr as unknown as Recognizer
  })().catch((err) => {
    loading = null
    throw err
  })
  return loading
}

/** Whisper writes "[BLANK_AUDIO]", "(music)" and the like for non-speech: drop them. */
const clean = (text: string) =>
  text
    .replace(/\[[^\]]*\]|\([^)]*\)/g, '')
    .replace(/\s+/g, ' ')
    .trim()

self.onmessage = async (e: MessageEvent<{ load: true } | { id: number; pcm: Float32Array }>) => {
  if ('load' in e.data) {
    try {
      await recognizer()
      postMessage({ status: 'ready' })
    } catch (err) {
      postMessage({ status: 'error', error: err instanceof Error ? err.message : String(err) })
    }
    return
  }
  const { id, pcm } = e.data
  try {
    const asr = await recognizer()
    const durationMs = Math.round((pcm.length / SAMPLE_RATE) * 1000)
    const out = await asr(pcm, { return_timestamps: true, chunk_length_s: 30 })
    const chunks = out.chunks?.length
      ? out.chunks
      : [{ timestamp: [0, null] as [number, null], text: out.text }]
    const segments = chunks
      .map((c) => ({
        start: Math.round(c.timestamp[0] * 1000),
        end: Math.min(durationMs, Math.round((c.timestamp[1] ?? durationMs / 1000) * 1000)),
        text: clean(c.text),
      }))
      .filter((s) => s.text)
    postMessage({ id, segments })
  } catch (err) {
    postMessage({ id, error: err instanceof Error ? err.message : String(err) })
  }
}
