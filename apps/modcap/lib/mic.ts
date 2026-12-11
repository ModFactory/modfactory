/**
 * Narration: ModCap records the participant's voice while a capture is recorded, so their AI
 * hears why they do things, not only what they click.
 *
 * Chrome only lets an extension use the mic after the user allows it on a visible extension
 * page, so first-time setup happens on mic.html. Recording itself runs in an offscreen
 * document (service workers can't capture audio). Clips go to the ModFactory server, which
 * transcribes them locally.
 */
import type { MicStatus } from '@modfactory/shared'

export interface MicSettings {
  /** Record narration during captures. */
  enabled: boolean
  /** 'default' follows the system's default input device. */
  deviceId: string
  /** Label of the chosen device, for display. */
  label: string | null
  /** Chrome's microphone permission for ModCap, as last seen by an extension page. */
  permission: PermissionState | 'unknown'
}

const MIC_KEY = 'mic'

export const defaultMic = (): MicSettings => ({
  enabled: true,
  deviceId: 'default',
  label: null,
  permission: 'unknown',
})

export async function getMic(): Promise<MicSettings> {
  const { [MIC_KEY]: mic } = await browser.storage.local.get(MIC_KEY)
  return { ...defaultMic(), ...(mic as Partial<MicSettings> | undefined) }
}

export async function updateMic(patch: Partial<MicSettings>): Promise<MicSettings> {
  const next = { ...(await getMic()), ...patch }
  await browser.storage.local.set({ [MIC_KEY]: next })
  return next
}

export function micStatus(mic: MicSettings): MicStatus {
  if (!mic.enabled) return 'off'
  if (mic.permission === 'granted') return 'ready'
  if (mic.permission === 'denied') return 'blocked'
  return 'needs-setup'
}

/** Ask Chrome what it currently allows. Works on extension pages (popup, mic, offscreen). */
export async function queryMicPermission(): Promise<PermissionState | 'unknown'> {
  try {
    const p = await navigator.permissions.query({ name: 'microphone' as PermissionName })
    return p.state
  } catch {
    return 'unknown'
  }
}

/** Open the microphone setup page in its own small window. */
export async function openMicSetup() {
  await browser.windows.create({
    url: browser.runtime.getURL('/mic.html'),
    type: 'popup',
    width: 480,
    height: 700,
    focused: true,
  })
}

/* ------------------------------ audio ------------------------------ */

export const SAMPLE_RATE = 16_000

export interface Clip {
  /** ms since the capture started */
  t: number
  durationMs: number
  /** 16 kHz mono 16-bit WAV, base64 */
  wav: string
}

export function audioConstraints(deviceId: string): MediaStreamConstraints {
  return {
    audio: {
      ...(deviceId && deviceId !== 'default' ? { deviceId: { exact: deviceId } } : {}),
      channelCount: 1,
      echoCancellation: true,
      noiseSuppression: true,
      autoGainControl: true,
    },
  }
}

/**
 * Pipe a mic stream into 16 kHz mono Float32 frames. Chrome resamples for us when the
 * AudioContext runs at 16 kHz.
 */
export async function pcmFrames(
  stream: MediaStream,
  onFrame: (frame: Float32Array) => void,
): Promise<() => Promise<void>> {
  const ctx = new AudioContext({ sampleRate: SAMPLE_RATE })
  // Pages without a click may start the context suspended.
  if (ctx.state !== 'running') await Promise.race([ctx.resume(), sleep(1000)])
  await ctx.audioWorklet.addModule(browser.runtime.getURL('/pcm-worklet.js'))
  const source = ctx.createMediaStreamSource(stream)
  const node = new AudioWorkletNode(ctx, 'pcm-tap')
  node.port.onmessage = (e: MessageEvent<Float32Array>) => onFrame(e.data)
  source.connect(node)
  // Keep the graph pulling without making a sound.
  const mute = ctx.createGain()
  mute.gain.value = 0
  node.connect(mute).connect(ctx.destination)
  return async () => {
    node.port.onmessage = null
    source.disconnect()
    await ctx.close().catch(() => {})
    for (const track of stream.getTracks()) track.stop()
  }
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

export const rms = (frame: Float32Array) => {
  let sum = 0
  for (const v of frame) sum += v * v
  return Math.sqrt(sum / (frame.length || 1))
}

/** 16-bit PCM WAV, base64. */
export function encodeWav(pcm: Float32Array): string {
  const buf = new ArrayBuffer(44 + pcm.length * 2)
  const v = new DataView(buf)
  const str = (off: number, s: string) => {
    for (let i = 0; i < s.length; i++) v.setUint8(off + i, s.charCodeAt(i))
  }
  str(0, 'RIFF')
  v.setUint32(4, 36 + pcm.length * 2, true)
  str(8, 'WAVEfmt ')
  v.setUint32(16, 16, true)
  v.setUint16(20, 1, true)
  v.setUint16(22, 1, true)
  v.setUint32(24, SAMPLE_RATE, true)
  v.setUint32(28, SAMPLE_RATE * 2, true)
  v.setUint16(32, 2, true)
  v.setUint16(34, 16, true)
  str(36, 'data')
  v.setUint32(40, pcm.length * 2, true)
  for (let i = 0; i < pcm.length; i++) {
    const s = Math.max(-1, Math.min(1, pcm[i] ?? 0))
    v.setInt16(44 + i * 2, s < 0 ? s * 0x8000 : s * 0x7fff, true)
  }
  const bytes = new Uint8Array(buf)
  let bin = ''
  for (let i = 0; i < bytes.length; i += 0x8000)
    bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  return btoa(bin)
}

const WINDOW = 480 // 30 ms
const PRE_ROLL = 10 // windows kept before speech starts (300 ms)
const END_SILENCE = 27 // ~800 ms of quiet ends a clip...
const SOFT_MAX = Math.round(20_000 / 30) // ...after 20 s, any short pause does
const SHORT_PAUSE = 8
const HARD_MAX = Math.round(28_000 / 30)
const MIN_SPEECH = 10 // at least 300 ms of speech, or the clip is dropped
const MIN_LEVEL = 0.003 // never treat anything quieter than this as speech
/** Loud enough that the participant is clearly being heard. */
export const HEARD_LEVEL = 0.006

/**
 * Cuts continuous audio into clips at pauses, so sentences aren't split and silence
 * isn't uploaded. Simple energy detection with an adaptive noise floor.
 */
export class Segmenter {
  private pending = new Float32Array(0)
  private samples = 0
  /** Background noise level, tracked from the quietest moments. */
  private floor = 0.002
  /** Loudest 30 ms window since the last stats() call. */
  private peak = 0
  private clipsCut = 0
  private preRoll: Float32Array[] = []
  private clip: Float32Array[] | null = null
  private clipStart = 0
  private silence = 0
  private speech = 0

  constructor(private onClip: (pcm: Float32Array, startSample: number) => void) {}

  push(frame: Float32Array) {
    const joined = new Float32Array(this.pending.length + frame.length)
    joined.set(this.pending)
    joined.set(frame, this.pending.length)
    let off = 0
    for (; off + WINDOW <= joined.length; off += WINDOW)
      this.window(joined.slice(off, off + WINDOW))
    this.pending = joined.slice(off)
  }

  private window(w: Float32Array) {
    const level = rms(w)
    this.peak = Math.max(this.peak, level)
    // Speech is loud relative to the room, not to a fixed level: laptop mics with Chrome's
    // noise suppression can deliver normal speech at very low levels.
    const loud = level > Math.max(MIN_LEVEL, this.floor * 3)
    // Minimum tracking: drop quickly to quiet moments, creep up slowly so steady noise
    // (a fan) becomes the new floor instead of an endless clip.
    this.floor = level < this.floor ? this.floor * 0.9 + level * 0.1 : this.floor * 1.002

    if (!this.clip) {
      this.preRoll.push(w)
      if (this.preRoll.length > PRE_ROLL) this.preRoll.shift()
      if (loud) {
        this.clip = this.preRoll
        this.clipStart = this.samples - (this.preRoll.length - 1) * WINDOW
        this.preRoll = []
        this.silence = 0
        this.speech = 1
      }
    } else {
      this.clip.push(w)
      if (loud) {
        this.speech++
        this.silence = 0
      } else this.silence++
      const len = this.clip.length
      if (
        (this.silence >= END_SILENCE && len > 33) ||
        (len >= SOFT_MAX && this.silence >= SHORT_PAUSE) ||
        len >= HARD_MAX
      )
        this.flush()
    }
    this.samples += WINDOW
  }

  /** Levels since the last call, for health reporting. */
  stats() {
    const out = { peak: this.peak, floor: this.floor, clips: this.clipsCut, speaking: !!this.clip }
    this.peak = 0
    return out
  }

  /** Emit whatever is in progress (on stop). */
  flush() {
    const clip = this.clip
    this.clip = null
    if (!clip || this.speech < MIN_SPEECH) return
    this.clipsCut++
    // Keep ~300 ms of the trailing quiet.
    const keep = clip.length - Math.max(0, this.silence - PRE_ROLL)
    const pcm = new Float32Array(keep * WINDOW)
    for (let i = 0; i < keep; i++) pcm.set(clip[i] as Float32Array, i * WINDOW)
    this.onClip(pcm, this.clipStart)
  }
}
