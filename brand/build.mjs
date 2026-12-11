#!/usr/bin/env node
/**
 * Regenerates every derived brand asset from the icon SVGs in this folder.
 * Requires librsvg and ImageMagick (`brew install librsvg imagemagick`). Run: node brand/build.mjs
 *
 * SVGs are rendered with rsvg-convert: ImageMagick's built-in SVG renderer drops shapes
 * (the rotated rounded square in mf-icon.svg).
 */
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const here = path.dirname(fileURLToPath(import.meta.url))
const root = path.resolve(here, '..')

/** Rasterize `svg` to a `size` PNG; `pad` px of transparent margin on every side. */
function png(svg, out, size, pad = 0) {
  fs.mkdirSync(path.dirname(out), { recursive: true })
  const inner = String(size - 2 * pad)
  const raster = execFileSync('rsvg-convert', ['-w', inner, '-h', inner, path.join(here, svg)])
  execFileSync(
    'magick',
    [
      'png:-',
      '-background',
      'none',
      '-gravity',
      'center',
      '-extent',
      `${size}x${size}`,
      '-strip',
      '-depth',
      '8',
      out,
    ],
    { input: raster },
  )
  console.log('  wrote', path.relative(root, out))
}

// Console (also the server's connect page, which links /favicon.png)
png('mf-icon.svg', path.join(root, 'apps/console/public/favicon.png'), 256)
png('mf-icon.svg', path.join(root, 'apps/console/public/apple-touch-icon.png'), 180)

// ModCap (Chrome wants 16/32/48/128 PNGs; the 128 is a 96px icon with 16px padding, per the store)
for (const size of [16, 32, 48])
  png('modcap-icon.svg', path.join(root, `apps/modcap/public/icon/${size}.png`), size)
png('modcap-icon.svg', path.join(root, 'apps/modcap/public/icon/128.png'), 128, 16)
