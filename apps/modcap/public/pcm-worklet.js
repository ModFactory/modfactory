// Hands raw mono samples from the mic to ModCap (see lib/mic.ts). Batches ~32 ms per message.
class PcmTap extends AudioWorkletProcessor {
  constructor() {
    super()
    this.buf = new Float32Array(512)
    this.len = 0
  }
  process(inputs) {
    const ch = inputs[0]?.[0]
    if (ch) {
      for (let i = 0; i < ch.length; i++) {
        this.buf[this.len++] = ch[i]
        if (this.len === this.buf.length) {
          this.port.postMessage(this.buf)
          this.buf = new Float32Array(512)
          this.len = 0
        }
      }
    }
    return true
  }
}
registerProcessor('pcm-tap', PcmTap)
