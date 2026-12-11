import { randomBytes } from 'node:crypto'
import type { IdPrefix } from '@modfactory/shared'

const ALPHABET = '0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ'

function base62(bytes: number): string {
  const buf = randomBytes(bytes)
  let out = ''
  for (const b of buf) out += ALPHABET[b % 62]
  return out
}

/** Stripe-style prefixed ids: prj_4fT9kQ2mXa81. */
export const newId = (prefix: IdPrefix) => `${prefix}_${base62(14)}`

/** Secret bearer tokens. The prefix makes them greppable by secret scanners. */
export const newSecret = (kind: 'mcp' | 'ext' | 'ses' | 'inv') => `mf${kind}_${base62(32)}`
