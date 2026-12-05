import { randomBytes, randomInt } from 'node:crypto'
import { type IdPrefix, PARTICIPANT_CODE_LENGTH } from '@modfactory/shared'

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
export const newSecret = (kind: 'mcp' | 'ext' | 'ses') => `mf${kind}_${base62(32)}`

/** Short numeric participant code, e.g. 482913. */
export const newParticipantCode = () =>
  Array.from({ length: PARTICIPANT_CODE_LENGTH }, () => randomInt(10)).join('')
