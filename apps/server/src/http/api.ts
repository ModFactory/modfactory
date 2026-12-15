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
import { emailStatus } from '../lib/email.ts'
import { newId, newSecret } from '../lib/ids.ts'
import { findModcapBuild } from '../lib/modcap.ts'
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

const Email = z.email().trim().max(320)

api.post(
  '/projects/:id/participants',
  zValidator(
    'json',
    z.object({
      name: z.string().trim().min(1).max(200),
      role: z.string().trim().max(200).optional(),
      email: Email.optional().or(z.literal('')),
    }),
  ),
  (c) => {
    const participant = domain.createParticipant(c.req.param('id'), c.req.valid('json'))
    return c.json({ participant }, 201)
  },
)

/**
 * A new one-time connect link, and the invite message to send with it. Replaces any earlier
 * link and disconnects their current ModCap.
 */
api.post('/participants/:id/invite', (c) =>
  c.json(domain.inviteParticipant(c.req.param('id'), actorOf(c.get('user')))),
)

/** Sends an invite from the console's draft: the admin reads it, edits it if they like, sends. */
api.post(
  '/participants/:id/invite/email',
  zValidator(
    'json',
    z.object({
      code: z.string().trim().min(1).max(200),
      to: Email,
      subject: z.string().trim().min(1).max(300),
      text: z.string().trim().min(1).max(20_000),
    }),
  ),
  async (c) =>
    c.json({ participant: await domain.emailInvite(c.req.param('id'), c.req.valid('json')) }),
)

api.patch(
  '/participants/:id',
  zValidator(
    'json',
    z.object({
      name: z.string().trim().min(1).max(200).optional(),
      role: z.string().trim().max(200).nullable().optional(),
      email: Email.nullable().optional().or(z.literal('')),
    }),
  ),
  (c) => c.json({ participant: domain.updateParticipant(c.req.param('id'), c.req.valid('json')) }),
)

/** Whether invites go out by email. Never the SMTP address: it holds a password. */
api.get('/email', (c) => c.json(emailStatus()))

/** Participants are disabled, not deleted, so their captures and findings stay. */
api.post('/participants/:id/disable', (c) => {
  domain.disableParticipant(c.req.param('id'))
  return c.json({ ok: true })
})

api.post('/participants/:id/enable', (c) => {
  domain.enableParticipant(c.req.param('id'))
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

const FlowUpdate = FlowInput.partial().extend({
  /** The flow's whole tag list (replaces it). Normalized and deduplicated by the domain. */
  tags: z.array(z.string().max(200)).max(100).optional(),
})

api.patch('/flows/:id', zValidator('json', FlowUpdate), (c) =>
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
      participantId: z.string().optional(),
      status: CaptureStatus.optional(),
    }),
  ),
  (c) => c.json({ captures: domain.listCaptures(c.req.valid('query')) }),
)

api.get('/captures/:id', (c) => {
  const capture = domain.getCapture(c.req.param('id'))
  return c.json({ capture, findings: domain.listFindings({ captureId: capture.id }) })
})

/** Name a capture (an exception case, a bug demo), or clear its name with null or "". */
api.patch(
  '/captures/:id',
  zValidator('json', z.object({ name: z.string().max(500).nullable() })),
  (c) => c.json({ capture: domain.renameCapture(c.req.param('id'), c.req.valid('json').name) }),
)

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
  return c.body(fs.readFileSync(blob.absPath), 200, {
    'content-type': blob.mime,
    'cache-control': 'private, max-age=31536000, immutable',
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

api.post('/admin/email/test', zValidator('json', z.object({ to: Email })), async (c) => {
  await domain.sendTestEmail(c.req.valid('json').to)
  return c.json({ ok: true })
})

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
