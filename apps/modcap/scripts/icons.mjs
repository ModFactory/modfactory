// Generates public/icon/{16,32,48,128}.png: a violet rounded square with a white "M".
// Dependency-free: rasterizes simple shapes and writes PNGs with node:zlib.
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import zlib from 'node:zlib'

const outDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../public/icon')
fs.mkdirSync(outDir, { recursive: true })

const crcTable = Array.from({ length: 256 }, (_, n) => {
  let c = n
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
  return c >>> 0
})
const crc32 = (buf) => {
  let c = 0xffffffff
  for (const b of buf) c = crcTable[(c ^ b) & 0xff] ^ (c >>> 8)
  return (c ^ 0xffffffff) >>> 0
}
const chunk = (type, data) => {
  const len = Buffer.alloc(4)
  len.writeUInt32BE(data.length)
  const td = Buffer.concat([Buffer.from(type), data])
  const crc = Buffer.alloc(4)
  crc.writeUInt32BE(crc32(td))
  return Buffer.concat([len, td, crc])
}

// Distance from point p to segment ab.
const segDist = (px, py, ax, ay, bx, by) => {
  const dx = bx - ax
  const dy = by - ay
  const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy)))
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy))
}

// Coverage (0..1) of the shape at a unit-square coordinate, sampled with 4x4 supersampling.
function render(size) {
  const px = Buffer.alloc(size * size * 4)
  const r = 0.22 // corner radius
  const M = [
    [0.27, 0.74, 0.27, 0.28],
    [0.27, 0.28, 0.5, 0.56],
    [0.5, 0.56, 0.73, 0.28],
    [0.73, 0.28, 0.73, 0.74],
  ]
  const stroke = size <= 16 ? 0.085 : 0.065
  const S = 4
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let bg = 0
      let fg = 0
      for (let sy = 0; sy < S; sy++) {
        for (let sx = 0; sx < S; sx++) {
          const u = (x + (sx + 0.5) / S) / size
          const v = (y + (sy + 0.5) / S) / size
          const cx = Math.min(Math.max(u, r), 1 - r)
          const cy = Math.min(Math.max(v, r), 1 - r)
          if (Math.hypot(u - cx, v - cy) <= r) {
            bg++
            if (M.some(([ax, ay, bx, by]) => segDist(u, v, ax, ay, bx, by) <= stroke)) fg++
          }
        }
      }
      const a = bg / (S * S)
      const f = bg ? fg / bg : 0
      const i = (y * size + x) * 4
      // #7c5cff blended toward white by letter coverage
      px[i] = Math.round(0x7c + (255 - 0x7c) * f)
      px[i + 1] = Math.round(0x5c + (255 - 0x5c) * f)
      px[i + 2] = 255
      px[i + 3] = Math.round(a * 255)
    }
  }
  return px
}

function png(size) {
  const rgba = render(size)
  const raw = Buffer.alloc((size * 4 + 1) * size)
  for (let y = 0; y < size; y++) {
    raw[y * (size * 4 + 1)] = 0
    rgba.copy(raw, y * (size * 4 + 1) + 1, y * size * 4, (y + 1) * size * 4)
  }
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(size, 0)
  ihdr.writeUInt32BE(size, 4)
  ihdr[8] = 8 // bit depth
  ihdr[9] = 6 // RGBA
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', zlib.deflateSync(raw)),
    chunk('IEND', Buffer.alloc(0)),
  ])
}

for (const size of [16, 32, 48, 128]) {
  fs.writeFileSync(path.join(outDir, `${size}.png`), png(size))
}
console.log(`Wrote icons to ${outDir}`)
