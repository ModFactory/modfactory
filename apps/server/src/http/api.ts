/** Console API: everything the admin web app calls. Session-cookie auth. */
import fs from 'node:fs'
import { zValidator } from '@hono/zod-validator'
import { CaptureStatus, FindingKind, MCP_PATH } from '@modfactory/shared'
import { count, desc, eq } from 'drizzle-orm'
import { Hono, type MiddlewareHandler } from 'hono'
import { streamSSE } from 'hono/streaming'
import { z } from 'zod'
import { config } from '../config.ts'
import { db, now, schema } from '../db/index.ts'
import * as domain from '../domain.ts'
import { bus } from '../lib/bus.ts'
import { hashPassword, hashToken, verifyPassword } from '../lib/crypto.ts'
import { newId, newSecret } from '../lib/ids.ts'
import { findModcapBuild } from '../lib/modcap.ts'
import { transcriberStatus } from '../lib/transcribe.ts'
import { VERSION } from '../version.ts'
import {
  type Env,
  endSession,
  isLocalRequest,
  requireUser,
  sessionUser,
  startSession,
} from './auth.ts'

const actorOf = (user: Env['Variables']['user']): domain.Actor => ({
  userId: user.id,
  displayName: user.displayName ?? user.username,
})

const userCount = () => db.select({ n: count() }).from(schema.users).get()?.n ?? 0

export const api = new Hono<Env>()

/* ------------------------- public: info, setup ----------------------- */

api.get('/info', (c) => {
  const build = findModcapBuild()
  return c.json({
    name: 'ModFactory',
    version: VERSION,
    publicUrl: config.publicUrl,
    mcpUrl: `${config.publicUrl}${MCP_PATH}`,
    modcapInstallUrl: config.modcapInstallUrl || null,
    modcap: {
      /** Version of the ModCap build bundled with this server, if built. */
      version: build?.version ?? null,
      downloadUrl: build?.zipPath ? '/downloads/modcap.zip' : null,
      storeUrl: config.modcapInstallUrl || null,
    },
    transcription: transcriberStatus(),
  })
})

/**
 * First run: no users yet. Only a request from this machine may claim ownership,
 * so a server exposed on a network cannot be taken over by a stranger.
 */
api.get('/setup', (c) => c.json({ needsSetup: userCount() === 0, isLocal: isLocalRequest(c) }))

const Credentials = z.object({
  username: z.string().trim().min(2).max(64),
  password: z.string().min(8).max(200),
  displayName: z.string().trim().max(100).optional(),
})

api.post('/setup', zValidator('json', Credentials), async (c) => {
  if (userCount() > 0) return c.json({ error: 'Setup is already complete' }, 409)
  if (!isLocalRequest(c))
    return c.json({ error: 'Setup must be done from the machine running ModFactory' }, 403)
  const body = c.req.valid('json')
  const id = newId('usr')
  db.insert(schema.users)
    .values({
      id,
      username: body.username,
      displayName: body.displayName || body.username,
      passwordHash: await hashPassword(body.password),
      role: 'owner',
    })
    .run()
  startSession(c, id)
  return c.json({ ok: true })
})

api.post(
  '/auth/login',
  zValidator('json', Credentials.pick({ username: true, password: true })),
  async (c) => {
    const { username, password } = c.req.valid('json')
    const user = db.select().from(schema.users).where(eq(schema.users.username, username)).get()
    if (!user || !(await verifyPassword(password, user.passwordHash))) {
      return c.json({ error: 'Wrong username or password' }, 401)
    }
    startSession(c, user.id)
    return c.json({ ok: true })
  },
)

api.post('/auth/logout', (c) => {
  endSession(c)
  return c.json({ ok: true })
})

api.get('/auth/me', (c) => {
  const user = sessionUser(c)
  return user ? c.json({ user }) : c.json({ error: 'Not signed in' }, 401)
})

/* ---------------------------- authed below --------------------------- */

api.use('/projects/*', requireUser)
api.use('/projects', requireUser)
api.use('/flows/*', requireUser)
api.use('/flows', requireUser)
api.use('/captures/*', requireUser)
api.use('/captures', requireUser)
api.use('/requests/*', requireUser)
api.use('/participants/*', requireUser)
api.use('/findings', requireUser)
api.use('/blobs/*', requireUser)
api.use('/tokens/*', requireUser)
api.use('/tokens', requireUser)
api.use('/stream', requireUser)
api.use('/onboarding', requireUser)
api.use('/admin/*', requireUser)

api.get('/projects', (c) => c.json({ projects: domain.listProjects() }))

api.post(
  '/projects',
  zValidator(
    'json',
    z.object({
      name: z.string().trim().min(1).max(200),
      targetUrl: z.url().optional().or(z.literal('')),
      description: z.string().max(2000).optional(),
    }),
  ),
  (c) => {
    const body = c.req.valid('json')
    const project = domain.createProject(
      { ...body, targetUrl: body.targetUrl || null },
      actorOf(c.get('user')),
    )
    return c.json({ project }, 201)
  },
)

api.get('/projects/:id', (c) => {
  const project = domain.getProject(c.req.param('id'))
  return c.json({
    project,
    participants: domain.listParticipants(project.id),
    flows: domain.listFlows({ projectId: project.id }),
    captures: domain.listCaptures({ projectId: project.id }),
  })
})

const FlowInput = z.object({
  name: z.string().trim().min(1).max(200),
  description: z.string().trim().max(2000).nullable().optional(),
})

api.post('/projects/:id/flows', zValidator('json', FlowInput), (c) => {
  const flow = domain.createFlow(c.req.param('id'), c.req.valid('json'), actorOf(c.get('user')))
  return c.json({ flow }, 201)
})

api.post(
  '/projects/:id/participants',
  zValidator(
    'json',
    z.object({
      name: z.string().trim().min(1).max(200),
      role: z.string().trim().max(200).optional(),
    }),
  ),
  (c) => {
    const participant = domain.createParticipant(c.req.param('id'), c.req.valid('json'))
    return c.json(
      { participant, connectUrl: `${config.publicUrl}/connect?code=${participant.code}` },
      201,
    )
  },
)

api.delete('/participants/:id', (c) => {
  db.delete(schema.participants)
    .where(eq(schema.participants.id, c.req.param('id')))
    .run()
  return c.json({ ok: true })
})

/** Unlink: the extension's token stops working and the participant must re-enter their code. */
api.post('/participants/:id/unlink', (c) => {
  db.update(schema.participants)
    .set({ extTokenHash: null, linkedAt: null })
    .where(eq(schema.participants.id, c.req.param('id')))
    .run()
  return c.json({ ok: true })
})

api.get('/flows', zValidator('query', z.object({ projectId: z.string().optional() })), (c) =>
  c.json({ flows: domain.listFlows(c.req.valid('query')) }),
)

api.get('/flows/:id', (c) => {
  const flow = domain.getFlow(c.req.param('id'))
  return c.json({
    flow,
    captures: domain.listCaptures({ flowId: flow.id }),
    requests: domain.listRequests({ flowId: flow.id }),
    participants: domain.listParticipants(flow.projectId),
  })
})

api.patch('/flows/:id', zValidator('json', FlowInput.partial()), (c) =>
  c.json({ flow: domain.updateFlow(c.req.param('id'), c.req.valid('json')) }),
)

api.delete('/flows/:id', (c) => {
  domain.deleteFlow(c.req.param('id'))
  return c.json({ ok: true })
})

/** Ask participants to capture this flow. ModCap shows them the request. */
api.post(
  '/flows/:id/requests',
  zValidator(
    'json',
    z.object({
      participantIds: z.array(z.string()).min(1).max(200),
      note: z.string().trim().max(2000).nullable().optional(),
    }),
  ),
  (c) =>
    c.json(
      domain.createRequests(c.req.param('id'), c.req.valid('json'), actorOf(c.get('user'))),
      201,
    ),
)

api.post('/requests/:id/cancel', (c) => {
  domain.cancelRequest(c.req.param('id'))
  return c.json({ ok: true })
})

api.get(
  '/captures',
  zValidator(
    'query',
    z.object({
      projectId: z.string().optional(),
      flowId: z.string().optional(),
      status: CaptureStatus.optional(),
    }),
  ),
  (c) => c.json({ captures: domain.listCaptures(c.req.valid('query')) }),
)

api.get('/captures/:id', (c) => {
  const capture = domain.getCapture(c.req.param('id'))
  return c.json({ capture, findings: domain.listFindings({ captureId: capture.id }) })
})

/** File a capture under another flow of the same project. */
api.post('/captures/:id/move', zValidator('json', z.object({ flowId: z.string() })), (c) =>
  c.json({ capture: domain.moveCapture(c.req.param('id'), c.req.valid('json').flowId) }),
)

api.get(
  '/captures/:id/events',
  zValidator(
    'query',
    z.object({
      after: z.coerce.number().int().optional(),
      limit: z.coerce.number().int().max(1000).optional(),
      types: z.string().optional(),
    }),
  ),
  (c) => {
    const q = c.req.valid('query')
    const events = domain.getCaptureEvents(c.req.param('id'), {
      afterSeq: q.after,
      limit: q.limit ?? 500,
      types: q.types?.split(',').filter(Boolean),
    })
    return c.json({ events })
  },
)

api.get(
  '/findings',
  zValidator(
    'query',
    z.object({
      projectId: z.string().optional(),
      flowId: z.string().optional(),
      captureId: z.string().optional(),
      kind: FindingKind.optional(),
    }),
  ),
  (c) => c.json({ findings: domain.listFindings(c.req.valid('query')) }),
)

api.get('/blobs/:id', (c) => {
  const blob = domain.getBlob(c.req.param('id'))
  const body = fs.readFileSync(blob.absPath)
  const headers = {
    'content-type': blob.mime,
    'cache-control': 'private, max-age=31536000, immutable',
    // Voice clips: browsers only let you jump around in audio when the server serves ranges.
    'accept-ranges': 'bytes',
  }
  const range = /^bytes=(\d*)-(\d*)$/.exec(c.req.header('range') ?? '')
  if (!range) return c.body(body, 200, headers)
  const size = body.length
  // "bytes=100-199", "bytes=100-" (to the end) or "bytes=-500" (the last 500 bytes).
  const start = range[1] ? Number(range[1]) : Math.max(0, size - Number(range[2] || 0))
  const end = range[1] && range[2] ? Math.min(Number(range[2]), size - 1) : size - 1
  if (start > end || start >= size)
    return c.body(null, 416, { ...headers, 'content-range': `bytes */${size}` })
  return c.body(body.subarray(start, end + 1), 206, {
    ...headers,
    'content-range': `bytes ${start}-${end}/${size}`,
  })
})

/* ------------------------------ onboarding --------------------------- */

/** State the setup wizard resumes from: the first project, its first participant, their latest capture. */
api.get('/onboarding', (c) => c.json(domain.onboardingState(c.get('user').id)))

/* ------------------------------ admin -------------------------------- */

/** Owner only: server details and the danger zone. */
const requireOwner: MiddlewareHandler<Env> = async (c, next) => {
  if (c.get('user').role !== 'owner') return c.json({ error: 'Only the owner can do this' }, 403)
  await next()
}
api.use('/admin/*', requireOwner)

api.get('/admin/storage', (c) => c.json(domain.storageSummary()))

const ResetRequest = z.object({
  scope: z.enum(['project-data', 'everything']),
  password: z.string().min(1),
  /** Typed confirmation, so a stray click can't do this. */
  confirm: z.string(),
})

const CONFIRM_PHRASE = {
  'project-data': 'delete project data',
  everything: 'reset modfactory',
} as const

api.post('/admin/reset', zValidator('json', ResetRequest), async (c) => {
  const { scope, password, confirm } = c.req.valid('json')
  if (confirm.trim().toLowerCase() !== CONFIRM_PHRASE[scope]) {
    return c.json({ error: `Type "${CONFIRM_PHRASE[scope]}" to confirm` }, 400)
  }
  const owner = db
    .select()
    .from(schema.users)
    .where(eq(schema.users.id, c.get('user').id))
    .get()
  if (!owner || !(await verifyPassword(password, owner.passwordHash))) {
    return c.json({ error: 'Wrong password' }, 403)
  }
  if (scope === 'project-data') {
    domain.deleteAllProjectData()
    return c.json({ ok: true, scope })
  }
  domain.factoryReset()
  endSession(c)
  return c.json({ ok: true, scope })
})

/* ----------------------- MCP personal access tokens ------------------ */

api.get('/tokens', (c) => {
  const tokens = db
    .select({
      id: schema.mcpTokens.id,
      name: schema.mcpTokens.name,
      lastUsedAt: schema.mcpTokens.lastUsedAt,
      lastClient: schema.mcpTokens.lastClient,
      revokedAt: schema.mcpTokens.revokedAt,
      createdAt: schema.mcpTokens.createdAt,
    })
    .from(schema.mcpTokens)
    .where(eq(schema.mcpTokens.userId, c.get('user').id))
    .orderBy(desc(schema.mcpTokens.createdAt))
    .all()
  return c.json({ tokens })
})

api.post(
  '/tokens',
  zValidator('json', z.object({ name: z.string().trim().min(1).max(100) })),
  (c) => {
    const token = newSecret('mcp')
    const id = newId('tok')
    db.insert(schema.mcpTokens)
      .values({
        id,
        userId: c.get('user').id,
        name: c.req.valid('json').name,
        tokenHash: hashToken(token),
      })
      .run()
    // The plaintext token is returned once and never stored.
    return c.json({ id, token, mcpUrl: `${config.publicUrl}${MCP_PATH}` }, 201)
  },
)

api.delete('/tokens/:id', (c) => {
  db.update(schema.mcpTokens)
    .set({ revokedAt: now() })
    .where(eq(schema.mcpTokens.id, c.req.param('id')))
    .run()
  return c.json({ ok: true })
})

/* --------------------------- live updates (SSE) ---------------------- */

api.get('/stream', (c) =>
  streamSSE(c, async (stream) => {
    const unsubscribe = bus.subscribe((event) => {
      void stream.writeSSE({ event: event.type, data: JSON.stringify(event) })
    })
    stream.onAbort(unsubscribe)
    await stream.writeSSE({ event: 'ready', data: '{}' })
    while (!stream.aborted) {
      await stream.sleep(25_000)
      await stream.writeSSE({ event: 'ping', data: '{}' })
    }
    unsubscribe()
  }),
)
