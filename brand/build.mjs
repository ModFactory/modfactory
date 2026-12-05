#!/usr/bin/env node
/**
 * Regenerates every derived brand asset from the two marks in this folder.
 * Requires ImageMagick (`brew install imagemagick`). Run: node brand/build.mjs
 *
 * The marks were traced (potrace) from the artwork PSD/PNGs kept outside the repo.
 */
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const here = path.dirname(fileURLToPath(import.meta.url))
const root = path.resolve(here, '..')
const INK = '#17181a'

function readMark(file) {
  const svg = fs.readFileSync(path.join(here, file), 'utf8')
  const [, , w, h] = svg
    .match(/viewBox="([^"]+)"/)[1]
    .split(/\s+/)
    .map(Number)
  const inner = svg.match(/<g[\s\S]*<\/g>/)[0]
  return { w, h, inner }
}

/** White mark on a rounded ink square. `fill` = share of the width the mark takes. */
function icon({ w, h, inner }, { fill, radius, title }) {
  const size = 1024
  const scale = (size * fill) / w
  const tx = (size - w * scale) / 2
  const ty = (size - h * scale) / 2
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${size} ${size}"><title>${title}</title><rect width="${size}" height="${size}" rx="${radius}" fill="${INK}"/><g transform="translate(${tx.toFixed(2)},${ty.toFixed(2)}) scale(${scale.toFixed(5)})" fill="#fff">${inner}</g></svg>\n`
}

function png(svg, out, size) {
  const tmp = path.join(os.tmpdir(), `brand-${process.pid}-${size}.svg`)
  fs.writeFileSync(tmp, svg)
  fs.mkdirSync(path.dirname(out), { recursive: true })
  execFileSync('magick', [
    '-density',
    '400',
    '-background',
    'none',
    tmp,
    '-resize',
    `${size}x${size}`,
    out,
  ])
  fs.rmSync(tmp)
  console.log('  wrote', path.relative(root, out))
}

const mf = readMark('modfactory-mark.svg')
const mc = readMark('modcap-mark.svg')

// Canonical app icons (also used as favicons).
const mfIcon = icon(mf, { fill: 0.66, radius: 224, title: 'ModFactory' })
const mcIcon = icon(mc, { fill: 0.66, radius: 224, title: 'ModCap' })
// Toolbar sizes: mark fills more of the square so it reads at 16px.
const mcIconSmall = icon(mc, { fill: 0.84, radius: 192, title: 'ModCap' })

fs.writeFileSync(path.join(here, 'modfactory-icon.svg'), mfIcon)
fs.writeFileSync(path.join(here, 'modcap-icon.svg'), mcIcon)

// Console
fs.writeFileSync(path.join(root, 'apps/console/public/favicon.svg'), mfIcon)
png(mfIcon, path.join(root, 'apps/console/public/apple-touch-icon.png'), 180)

// ModCap (Chrome wants 16/32/48/128 PNGs)
for (const size of [16, 32])
  png(mcIconSmall, path.join(root, `apps/modcap/public/icon/${size}.png`), size)
for (const size of [48, 128])
  png(mcIcon, path.join(root, `apps/modcap/public/icon/${size}.png`), size)
