/** ModCap API: what the browser extension calls. Bearer-token auth (participant link token). */

import { zValidator } from '@hono/zod-validator'
import {
  ExtAppendEventsRequest,
  type ExtFlowsResponse,
  ExtLinkRequest,
  type ExtLinkResponse,
  type ExtRequestsResponse,
  ExtStartCaptureRequest,
  type ExtStartCaptureResponse,
  ExtStopCaptureRequest,
  LegacyExtStartFlowRequest,
  type LegacyExtStartFlowResponse,
  MODCAP_VERSION_HEADER,
} from '@modfactory/shared'
import { and, eq } from 'drizzle-orm'
import { Hono } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import { cors } from 'hono/cors'
import { db, schema } from '../db/index.ts'
import * as domain from '../domain.ts'
import { rateLimiter } from '../lib/rateLimit.ts'
import { clientAddress, type Env, requireParticipant } from './auth.ts'

export const ext = new Hono<Env>()

// Token auth, no cookies: any origin may call, including chrome-extension://.
ext.use(
  '*',
  cors({ origin: '*', allowHeaders: ['authorization', 'content-type', MODCAP_VERSION_HEADER] }),
)

// Batches carry screenshots as data URLs; cap them well above a normal batch.
ext.use('/captures/*', bodyLimit({ maxSize: 25 * 1024 * 1024 }))
ext.use('/flows/*', bodyLimit({ maxSize: 25 * 1024 * 1024 }))

// Codes are only 6 digits, so throttle guessing per client address.
// Links carry a 190-bit secret, so this only stops floods, not guessing.
const linkAttempts = rateLimiter({ limit: 30, windowMs: 60_000 })

/** Trade a connect link's one-time secret for a long-lived extension token. */
ext.post('/link', zValidator('json', ExtLinkRequest), (c) => {
  if (!linkAttempts(clientAddress(c) ?? 'unknown')) {
    return c.json({ error: 'Too many attempts. Wait a minute and try again.' }, 429)
  }
  const body = c.req.valid('json')
  const { token, participant, project } = domain.redeemInvite(
    body.code,
    body.modcapVersion ?? c.req.header(MODCAP_VERSION_HEADER) ?? null,
  )
  const res: ExtLinkResponse = {
    token,
    participant: { id: participant.id, name: participant.name, role: participant.role },
    project: { id: project.id, name: project.name, targetUrl: project.targetUrl },
  }
  return c.json(res)
})

ext.use('/me', requireParticipant)
ext.use('/captures', requireParticipant)
ext.use('/captures/*', requireParticipant)
ext.use('/requests', requireParticipant)
ext.use('/requests/*', requireParticipant)
ext.use('/flows', requireParticipant)
ext.use('/flows/*', requireParticipant)

ext.get('/me', (c) => {
  const p = c.get('participant')
  const project = domain.getProject(p.projectId)
  return c.json({
    participant: { id: p.id, name: p.name, role: p.role },
    project: { id: project.id, name: project.name, targetUrl: project.targetUrl },
  })
})

/** The project's flows, for ModCap's "which flow is this?" picker. */
ext.get('/flows', (c) => {
  const flows = domain.listFlows({ projectId: c.get('participant').projectId })
  const res: ExtFlowsResponse = {
    flows: flows.map((f) => ({ id: f.id, name: f.name, description: f.description })),
  }
  return c.json(res)
})

/** The participant's open capture requests. ModCap polls this for its badge and prompt. */
ext.get('/requests', (c) => {
  const requests = domain.listRequests({ participantId: c.get('participant').id, open: true })
  const res: ExtRequestsResponse = {
    requests: requests.map((r) => ({
      id: r.id,
      flow: { id: r.flowId, name: r.flowName, description: r.flowDescription },
      note: r.note,
      status: r.status,
      requestedBy: r.requestedBy,
      createdAt: r.createdAt,
    })),
  }
  return c.json(res)
})

ext.post('/requests/:id/decline', (c) => {
  domain.declineRequest(c.req.param('id'), c.get('participant').id)
  return c.json({ ok: true })
})

ext.post('/captures', zValidator('json', ExtStartCaptureRequest), (c) => {
  const res: ExtStartCaptureResponse = domain.startCapture(
    c.get('participant'),
    c.req.valid('json'),
  )
  return c.json(res, 201)
})

/**
 * Only the participant who started a capture may write to it. ModCap 0.2 may still hold
 * a pre-migration id (flw_X, now capture cap_X) if it was recording during the upgrade.
 */
function ownCapture(id: string, participantId: string): string {
  const captureId = id.startsWith('flw_') ? `cap_${id.slice(4)}` : id
  const capture = db
    .select({ id: schema.captures.id })
    .from(schema.captures)
    .where(and(eq(schema.captures.id, captureId), eq(schema.captures.participantId, participantId)))
    .get()
  if (!capture) throw new domain.DomainError('Capture not found', 404)
  return capture.id
}

// The capture routes. ModCap 0.2 and earlier, which called a recording a "flow", use the same
// ones under /flows: both paths are registered.
for (const base of ['/captures', '/flows']) {
  ext.post(`${base}/:id/events`, zValidator('json', ExtAppendEventsRequest), (c) => {
    const captureId = ownCapture(c.req.param('id'), c.get('participant').id)
    const { fromSeq, events } = c.req.valid('json')
    domain.appendEvents(captureId, fromSeq, events)
    return c.json({ ok: true, nextSeq: fromSeq + events.length })
  })

  ext.post(`${base}/:id/stop`, zValidator('json', ExtStopCaptureRequest), (c) => {
    const captureId = ownCapture(c.req.param('id'), c.get('participant').id)
    domain.stopCapture(captureId, c.req.valid('json').endedAt)
    return c.json({ ok: true })
  })
}

/** Legacy start (ModCap 0.2 and earlier): the capture gets a flow of its own. */
ext.post('/flows', zValidator('json', LegacyExtStartFlowRequest), (c) => {
  const { captureId } = domain.startLegacyCapture(c.get('participant'), c.req.valid('json'))
  const res: LegacyExtStartFlowResponse = { flowId: captureId }
  return c.json(res, 201)
})
