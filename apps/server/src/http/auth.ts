import { getConnInfo } from '@hono/node-server/conninfo'
import { and, eq, gt, isNull } from 'drizzle-orm'
import type { Context, MiddlewareHandler } from 'hono'
import { deleteCookie, getCookie, setCookie } from 'hono/cookie'
import { config } from '../config.ts'
import { db, now, schema } from '../db/index.ts'
import { hashToken } from '../lib/crypto.ts'
import { newSecret } from '../lib/ids.ts'

const SESSION_COOKIE = 'mf_session'

export type AuthedUser = Pick<
  typeof schema.users.$inferSelect,
  'id' | 'username' | 'displayName' | 'role'
>
export type Participant = typeof schema.participants.$inferSelect

export type Env = {
  Variables: {
    user: AuthedUser
    participant: Participant
  }
}

const userColumns = {
  id: schema.users.id,
  username: schema.users.username,
  displayName: schema.users.displayName,
  role: schema.users.role,
}

/** Remote address of the caller, or undefined when there is no socket (e.g. in tests). */
export function clientAddress(c: Context): string | undefined {
  try {
    return getConnInfo(c).remote.address
  } catch {
    return undefined
  }
}

export function isLocalRequest(c: Context): boolean {
  const addr = clientAddress(c) ?? ''
  return addr === '127.0.0.1' || addr === '::1' || addr === '::ffff:127.0.0.1'
}

export function startSession(c: Context, userId: string) {
  const token = newSecret('ses')
  const expiresAt = new Date(Date.now() + config.sessionTtlDays * 86_400_000).toISOString()
  db.insert(schema.sessions)
    .values({ tokenHash: hashToken(token), userId, expiresAt })
    .run()
  setCookie(c, SESSION_COOKIE, token, {
    httpOnly: true,
    sameSite: 'Lax',
    secure: config.publicUrl.startsWith('https://'),
    path: '/',
    expires: new Date(expiresAt),
  })
}

export function endSession(c: Context) {
  const token = getCookie(c, SESSION_COOKIE)
  if (token)
    db.delete(schema.sessions)
      .where(eq(schema.sessions.tokenHash, hashToken(token)))
      .run()
  deleteCookie(c, SESSION_COOKIE, { path: '/' })
}

export function sessionUser(c: Context): AuthedUser | undefined {
  const token = getCookie(c, SESSION_COOKIE)
  if (!token) return undefined
  return db
    .select(userColumns)
    .from(schema.sessions)
    .innerJoin(schema.users, eq(schema.users.id, schema.sessions.userId))
    .where(
      and(eq(schema.sessions.tokenHash, hashToken(token)), gt(schema.sessions.expiresAt, now())),
    )
    .get()
}

/** Console routes: a logged-in admin. */
export const requireUser: MiddlewareHandler<Env> = async (c, next) => {
  const user = sessionUser(c)
  if (!user) return c.json({ error: 'Not signed in' }, 401)
  c.set('user', user)
  await next()
}

const bearer = (c: Context) =>
  c.req
    .header('authorization')
    ?.replace(/^Bearer\s+/i, '')
    .trim()

/** ModCap routes: a linked participant's extension token. */
export const requireParticipant: MiddlewareHandler<Env> = async (c, next) => {
  const token = bearer(c)
  if (!token) return c.json({ error: 'Missing token' }, 401)
  const participant = db
    .select()
    .from(schema.participants)
    .where(eq(schema.participants.extTokenHash, hashToken(token)))
    .get()
  if (!participant)
    return c.json(
      { error: 'This extension is not linked. Enter your participant code again.' },
      401,
    )
  db.update(schema.participants)
    .set({ lastSeenAt: now() })
    .where(eq(schema.participants.id, participant.id))
    .run()
  c.set('participant', participant)
  await next()
}

/** MCP: a developer's personal access token. Identifies who ran the AI, for attribution. */
export function userFromMcpToken(token: string | undefined): AuthedUser | undefined {
  if (!token) return undefined
  const row = db
    .select({ ...userColumns, tokenId: schema.mcpTokens.id })
    .from(schema.mcpTokens)
    .innerJoin(schema.users, eq(schema.users.id, schema.mcpTokens.userId))
    .where(
      and(eq(schema.mcpTokens.tokenHash, hashToken(token)), isNull(schema.mcpTokens.revokedAt)),
    )
    .get()
  if (!row) return undefined
  db.update(schema.mcpTokens)
    .set({ lastUsedAt: now() })
    .where(eq(schema.mcpTokens.id, row.tokenId))
    .run()
  const { tokenId: _, ...user } = row
  return user
}

export { bearer }
