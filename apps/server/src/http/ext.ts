/** ModCap API: what the browser extension calls. Bearer-token auth (participant link token). */

import { zValidator } from '@hono/zod-validator'
import {
  ExtAppendEventsRequest,
  ExtAudioRequest,
  ExtLinkRequest,
  type ExtLinkResponse,
  ExtStartFlowRequest,
  ExtStopFlowRequest,
  MODCAP_VERSION_HEADER,
} from '@modfactory/shared'
import { and, eq } from 'drizzle-orm'
import { Hono } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import { cors } from 'hono/cors'
import { z } from 'zod'
import { db, now, schema } from '../db/index.ts'
import * as domain from '../domain.ts'
import { bus } from '../lib/bus.ts'
import { hashToken } from '../lib/crypto.ts'
import { newSecret } from '../lib/ids.ts'
import { rateLimiter } from '../lib/rateLimit.ts'
import { clientAddress, type Env, requireParticipant } from './auth.ts'

export const ext = new Hono<Env>()

// Token auth, no cookies: any origin may call, including chrome-extension://.
ext.use(
  '*',
  cors({ origin: '*', allowHeaders: ['authorization', 'content-type', MODCAP_VERSION_HEADER] }),
)

// Batches carry screenshots as data URLs; cap them well above a normal batch.
ext.use('/flows/*', bodyLimit({ maxSize: 25 * 1024 * 1024 }))

// Codes are only 6 digits, so throttle guessing per client address.
const linkAttempts = rateLimiter({ limit: 10, windowMs: 60_000 })

/** Trade a participant code for a long-lived extension token. */
ext.post('/link', zValidator('json', ExtLinkRequest), (c) => {
  if (!linkAttempts(clientAddress(c) ?? 'unknown')) {
    return c.json({ error: 'Too many attempts. Wait a minute and try again.' }, 429)
  }
  const body = c.req.valid('json')
  const participant = domain.findParticipantByCode(body.code)
  if (!participant)
    return c.json({ error: 'That code was not found. Check it with your ModFactory admin.' }, 404)
  const project = domain.getProject(participant.projectId)

  const token = newSecret('ext')
  db.update(schema.participants)
    .set({
      extTokenHash: hashToken(token),
      linkedAt: now(),
      lastSeenAt: now(),
      modcapVersion: body.modcapVersion ?? c.req.header(MODCAP_VERSION_HEADER) ?? null,
    })
    .where(eq(schema.participants.id, participant.id))
    .run()
  bus.publish({ type: 'participant.linked', projectId: project.id, participantId: participant.id })

  const res: ExtLinkResponse = {
    token,
    participant: { id: participant.id, name: participant.name, role: participant.role },
    project: { id: project.id, name: project.name, targetUrl: project.targetUrl },
  }
  return c.json(res)
})

ext.use('/me', requireParticipant)
ext.use('/transcribe', requireParticipant, bodyLimit({ maxSize: 2 * 1024 * 1024 }))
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

ext.post('/flows', zValidator('json', ExtStartFlowRequest), (c) => {
  const flowId = domain.startFlow(c.get('participant'), c.req.valid('json'))
  return c.json({ flowId }, 201)
})

/** Only the participant who started a flow may write to it. */
function ownFlow(flowId: string, participantId: string) {
  const flow = db
    .select({ id: schema.flows.id })
    .from(schema.flows)
    .where(and(eq(schema.flows.id, flowId), eq(schema.flows.participantId, participantId)))
    .get()
  if (!flow) throw new domain.DomainError('Flow not found', 404)
}

ext.post('/flows/:id/events', zValidator('json', ExtAppendEventsRequest), (c) => {
  const flowId = c.req.param('id')
  ownFlow(flowId, c.get('participant').id)
  const { fromSeq, events } = c.req.valid('json')
  domain.appendEvents(flowId, fromSeq, events)
  return c.json({ ok: true, nextSeq: fromSeq + events.length })
})

ext.post('/flows/:id/stop', zValidator('json', ExtStopFlowRequest), (c) => {
  const flowId = c.req.param('id')
  ownFlow(flowId, c.get('participant').id)
  domain.stopFlow(flowId, c.req.valid('json').endedAt)
  return c.json({ ok: true })
})

/** One clip of narration: stored, transcribed, and handed back for ModCap to put on the timeline. */
ext.post('/flows/:id/audio', zValidator('json', ExtAudioRequest), async (c) => {
  const flowId = c.req.param('id')
  ownFlow(flowId, c.get('participant').id)
  return c.json(await domain.addAudio(flowId, c.req.valid('json')))
})

/** ModCap's microphone test: transcribe a few seconds, keep nothing. */
ext.post(
  '/transcribe',
  zValidator('json', z.object({ wav: z.string().max(1_500_000) })),
  async (c) => c.json(await domain.transcribeTest(c.req.valid('json').wav)),
)
