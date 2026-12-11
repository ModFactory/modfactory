/**
 * Domain operations shared by the REST API (console, ModCap) and the MCP server (AIs).
 * Keep business rules here so both doors behave the same.
 */
import fs from 'node:fs'
import path from 'node:path'
import {
  type CaptureEvent,
  type CaptureStatus,
  type ExtAudioRequest,
  type ExtAudioResponse,
  FINDING_KINDS,
  type FindingKind,
  OPEN_REQUEST_STATUSES,
  type RequestStatus,
} from '@modfactory/shared'
import { aliasedTable, and, asc, count, desc, eq, gt, inArray, isNull, sql } from 'drizzle-orm'
import { config } from './config.ts'
import { db, now, schema } from './db/index.ts'
import { bus } from './lib/bus.ts'
import { newId, newParticipantCode } from './lib/ids.ts'
import { decodeWav, SAMPLE_RATE, transcribe } from './lib/transcribe.ts'

const {
  projects,
  participants,
  flows,
  captures,
  captureRequests,
  captureEvents,
  findings,
  blobs,
  users,
} = schema

/** Who is doing something: a console user, or a user's AI over MCP. */
export interface Actor {
  userId: string
  displayName: string
  /** MCP client name/version from the initialize handshake, e.g. "claude-code 2.3.1". */
  client?: string
}

export class DomainError extends Error {
  constructor(
    message: string,
    readonly status: 400 | 403 | 404 | 409 = 400,
  ) {
    super(message)
  }
}

/* ----------------------------- projects ----------------------------- */

export function listProjects() {
  const flowCounts = db
    .select({ projectId: flows.projectId, n: count().as('flow_n') })
    .from(flows)
    .groupBy(flows.projectId)
    .as('fc')
  const captureCounts = db
    .select({ projectId: captures.projectId, n: count().as('capture_n') })
    .from(captures)
    .groupBy(captures.projectId)
    .as('cc')
  return db
    .select({
      id: projects.id,
      name: projects.name,
      targetUrl: projects.targetUrl,
      description: projects.description,
      createdAt: projects.createdAt,
      flowCount: sql<number>`coalesce(${flowCounts.n}, 0)`,
      captureCount: sql<number>`coalesce(${captureCounts.n}, 0)`,
    })
    .from(projects)
    .leftJoin(flowCounts, eq(flowCounts.projectId, projects.id))
    .leftJoin(captureCounts, eq(captureCounts.projectId, projects.id))
    .orderBy(desc(projects.createdAt))
    .all()
}

export function getProject(id: string) {
  const project = db.select().from(projects).where(eq(projects.id, id)).get()
  if (!project) throw new DomainError(`Project ${id} not found`, 404)
  return project
}

export function createProject(
  input: { name: string; targetUrl?: string | null; description?: string | null },
  actor: Actor,
) {
  const row = {
    id: newId('prj'),
    name: input.name,
    targetUrl: input.targetUrl ?? null,
    description: input.description ?? null,
    createdBy: actor.userId,
  }
  db.insert(projects).values(row).run()
  return getProject(row.id)
}

/* --------------------------- participants --------------------------- */

export function listParticipants(projectId: string) {
  return db
    .select({
      id: participants.id,
      name: participants.name,
      role: participants.role,
      code: participants.code,
      linkedAt: participants.linkedAt,
      lastSeenAt: participants.lastSeenAt,
      modcapVersion: participants.modcapVersion,
      createdAt: participants.createdAt,
    })
    .from(participants)
    .where(eq(participants.projectId, projectId))
    .orderBy(asc(participants.createdAt))
    .all()
}

export function createParticipant(
  projectId: string,
  input: { name: string; role?: string | null },
) {
  getProject(projectId)
  // Codes are short, so retry on the (rare) collision.
  for (let attempt = 0; attempt < 10; attempt++) {
    const code = newParticipantCode()
    const taken = db
      .select({ id: participants.id })
      .from(participants)
      .where(eq(participants.code, code))
      .get()
    if (taken) continue
    const row = { id: newId('ptc'), projectId, name: input.name, role: input.role ?? null, code }
    db.insert(participants).values(row).run()
    return row
  }
  throw new Error('Could not allocate a participant code')
}

export function findParticipantByCode(code: string) {
  return db.select().from(participants).where(eq(participants.code, code.trim())).get()
}

/* ------------------------------- stats ------------------------------ */

/** Counts for the MCP hello tool: what's on this server right now. */
export function serverStats() {
  const projectCount = db.select({ n: count() }).from(projects).get()?.n ?? 0
  const flowCount = db.select({ n: count() }).from(flows).get()?.n ?? 0
  const byStatus = db
    .select({ status: captures.status, n: count() })
    .from(captures)
    .groupBy(captures.status)
    .all()
  const captureCounts = { capturing: 0, unprocessed: 0, processing: 0, processed: 0 }
  for (const row of byStatus) captureCounts[row.status] = row.n
  const openRequests =
    db
      .select({ n: count() })
      .from(captureRequests)
      .where(inArray(captureRequests.status, [...OPEN_REQUEST_STATUSES]))
      .get()?.n ?? 0
  return { projectCount, flowCount, captureCounts, openRequests }
}

/* ----------------------------- onboarding --------------------------- */

/** What the setup wizard needs to pick up where the admin left off. */
export function onboardingState(userId: string) {
  // The developer's own AI: their most recently used MCP token.
  const ai =
    db
      .select({
        tokenId: schema.mcpTokens.id,
        name: schema.mcpTokens.name,
        lastUsedAt: schema.mcpTokens.lastUsedAt,
        client: schema.mcpTokens.lastClient,
      })
      .from(schema.mcpTokens)
      .where(and(eq(schema.mcpTokens.userId, userId), isNull(schema.mcpTokens.revokedAt)))
      .orderBy(
        desc(sql`coalesce(${schema.mcpTokens.lastUsedAt}, '')`),
        desc(schema.mcpTokens.createdAt),
      )
      .limit(1)
      .get() ?? null

  const project =
    db
      .select({ id: projects.id, name: projects.name, targetUrl: projects.targetUrl })
      .from(projects)
      .orderBy(asc(projects.createdAt))
      .limit(1)
      .get() ?? null
  const participant = project ? (listParticipants(project.id)[0] ?? null) : null
  const capture = participant
    ? db
        .select({
          id: captures.id,
          flowId: captures.flowId,
          status: captures.status,
          eventCount: captures.eventCount,
          startedAt: captures.startedAt,
          processedByModel: captures.processedByModel,
        })
        .from(captures)
        .where(eq(captures.participantId, participant.id))
        .orderBy(desc(captures.startedAt))
        .limit(1)
        .get()
    : undefined
  const latestCapture = capture
    ? {
        ...capture,
        findingCount:
          db.select({ n: count() }).from(findings).where(eq(findings.captureId, capture.id)).get()
            ?.n ?? 0,
      }
    : null
  return { ai, project, participant, latestCapture }
}

/* ------------------------------- flows ------------------------------ */

const OPEN: RequestStatus[] = [...OPEN_REQUEST_STATUSES]

/** Flows compare by name without case: "Add customer" and "Add Customer" are one flow. */
const sameName = (name: string) => sql`lower(${flows.name}) = lower(${name.trim()})`

/** A project's flows, with how far along their captures and requests are. */
export function listFlows(filter: { projectId?: string } = {}) {
  const captureStats = db
    .select({
      flowId: captures.flowId,
      total: count().as('total'),
      processed: sql<number>`sum(case when ${captures.status} = 'processed' then 1 else 0 end)`.as(
        'processed',
      ),
      unprocessed:
        sql<number>`sum(case when ${captures.status} = 'unprocessed' then 1 else 0 end)`.as(
          'unprocessed',
        ),
      lastCapturedAt: sql<string | null>`max(${captures.startedAt})`.as('last_captured_at'),
    })
    .from(captures)
    .groupBy(captures.flowId)
    .as('cs')
  const openRequests = db
    .select({ flowId: captureRequests.flowId, n: count().as('n') })
    .from(captureRequests)
    .where(inArray(captureRequests.status, OPEN))
    .groupBy(captureRequests.flowId)
    .as('rq')
  return db
    .select({
      id: flows.id,
      projectId: flows.projectId,
      projectName: projects.name,
      name: flows.name,
      description: flows.description,
      createdAt: flows.createdAt,
      captureCount: sql<number>`coalesce(${captureStats.total}, 0)`,
      processedCount: sql<number>`coalesce(${captureStats.processed}, 0)`,
      unprocessedCount: sql<number>`coalesce(${captureStats.unprocessed}, 0)`,
      openRequestCount: sql<number>`coalesce(${openRequests.n}, 0)`,
      lastCapturedAt: captureStats.lastCapturedAt,
    })
    .from(flows)
    .innerJoin(projects, eq(projects.id, flows.projectId))
    .leftJoin(captureStats, eq(captureStats.flowId, flows.id))
    .leftJoin(openRequests, eq(openRequests.flowId, flows.id))
    .where(filter.projectId ? eq(flows.projectId, filter.projectId) : undefined)
    .orderBy(sql`${flows.name} collate nocase`)
    .all()
}

export function getFlow(id: string) {
  const row = db
    .select({
      flow: flows,
      project: { id: projects.id, name: projects.name, targetUrl: projects.targetUrl },
    })
    .from(flows)
    .innerJoin(projects, eq(projects.id, flows.projectId))
    .where(eq(flows.id, id))
    .get()
  if (!row) throw new DomainError(`Flow ${id} not found`, 404)
  return { ...row.flow, project: row.project }
}

function findFlowByName(projectId: string, name: string) {
  return db
    .select()
    .from(flows)
    .where(and(eq(flows.projectId, projectId), sameName(name)))
    .orderBy(asc(flows.createdAt))
    .get()
}

function assertNameFree(projectId: string, name: string, exceptId?: string) {
  const taken = findFlowByName(projectId, name)
  if (taken && taken.id !== exceptId)
    throw new DomainError(`This project already has a flow called "${taken.name}".`, 409)
}

function insertFlow(
  projectId: string,
  input: { name: string; description?: string | null },
  createdBy: string | null,
) {
  const id = newId('flw')
  db.insert(flows)
    .values({
      id,
      projectId,
      name: input.name.trim(),
      description: input.description?.trim() || null,
      createdBy,
    })
    .run()
  bus.publish({ type: 'flow.changed', projectId, flowId: id })
  return getFlow(id)
}

/** An admin names a business task for participants to capture. Names are unique per project. */
export function createFlow(
  projectId: string,
  input: { name: string; description?: string | null },
  actor: Actor,
) {
  getProject(projectId)
  assertNameFree(projectId, input.name)
  return insertFlow(projectId, input, actor.userId)
}

export function updateFlow(id: string, input: { name?: string; description?: string | null }) {
  const flow = getFlow(id)
  if (input.name !== undefined) assertNameFree(flow.projectId, input.name, id)
  db.update(flows)
    .set({
      ...(input.name !== undefined ? { name: input.name.trim() } : {}),
      ...(input.description !== undefined
        ? { description: input.description?.trim() || null }
        : {}),
    })
    .where(eq(flows.id, id))
    .run()
  bus.publish({ type: 'flow.changed', projectId: flow.projectId, flowId: id })
  return getFlow(id)
}

/** Delete an empty flow (and its requests). One with captures can't go: move them out first. */
export function deleteFlow(id: string) {
  const flow = getFlow(id)
  const n = db.select({ n: count() }).from(captures).where(eq(captures.flowId, id)).get()?.n ?? 0
  if (n > 0)
    throw new DomainError(
      `This flow has ${n} capture${n === 1 ? '' : 's'}. Move ${n === 1 ? 'it' : 'them'} to another flow first.`,
      409,
    )
  db.delete(flows).where(eq(flows.id, id)).run()
  bus.publish({ type: 'flow.changed', projectId: flow.projectId, flowId: id })
}

/* ------------------------------ captures ---------------------------- */

export function listCaptures(
  filter: {
    projectId?: string
    flowId?: string
    participantId?: string
    status?: CaptureStatus
    limit?: number
  } = {},
) {
  const where = and(
    filter.projectId ? eq(captures.projectId, filter.projectId) : undefined,
    filter.flowId ? eq(captures.flowId, filter.flowId) : undefined,
    filter.participantId ? eq(captures.participantId, filter.participantId) : undefined,
    filter.status ? eq(captures.status, filter.status) : undefined,
  )
  return db
    .select({
      id: captures.id,
      projectId: captures.projectId,
      projectName: projects.name,
      flowId: captures.flowId,
      flowName: flows.name,
      title: captures.title,
      status: captures.status,
      eventCount: captures.eventCount,
      startedAt: captures.startedAt,
      endedAt: captures.endedAt,
      processedAt: captures.processedAt,
      processedByModel: captures.processedByModel,
      participantId: captures.participantId,
      participantName: participants.name,
      participantRole: participants.role,
    })
    .from(captures)
    .innerJoin(participants, eq(participants.id, captures.participantId))
    .innerJoin(projects, eq(projects.id, captures.projectId))
    .innerJoin(flows, eq(flows.id, captures.flowId))
    .where(where)
    .orderBy(desc(captures.startedAt))
    .limit(filter.limit ?? 100)
    .all()
}

export function getCapture(id: string) {
  const row = db
    .select({
      capture: captures,
      flow: { id: flows.id, name: flows.name, description: flows.description },
      participant: { id: participants.id, name: participants.name, role: participants.role },
      project: { id: projects.id, name: projects.name, targetUrl: projects.targetUrl },
      processedBy: { id: users.id, displayName: users.displayName, username: users.username },
    })
    .from(captures)
    .innerJoin(flows, eq(flows.id, captures.flowId))
    .innerJoin(participants, eq(participants.id, captures.participantId))
    .innerJoin(projects, eq(projects.id, captures.projectId))
    .leftJoin(users, eq(users.id, captures.processedByUser))
    .where(eq(captures.id, id))
    .get()
  if (!row)
    throw new DomainError(
      id.startsWith('flw_')
        ? `${id} is a flow, not a capture. A flow's captures have ids starting cap_.`
        : `Capture ${id} not found`,
      404,
    )
  // The request it answered, if any: the admin's note says what they wanted to see.
  const request =
    db
      .select({ id: captureRequests.id, note: captureRequests.note })
      .from(captureRequests)
      .where(eq(captureRequests.captureId, id))
      .get() ?? null
  return {
    ...row.capture,
    flow: row.flow,
    participant: row.participant,
    project: row.project,
    processedBy: row.processedBy,
    request,
  }
}

/**
 * Start a capture. ModCap says which flow it is for: by answering a request, by picking a
 * flow, or by naming one (an existing flow of that name, or a new one).
 */
export function startCapture(
  participant: { id: string; projectId: string },
  input: {
    requestId?: string
    flowId?: string
    flowName?: string
    title?: string
    startUrl?: string
    startedAt?: string
  },
) {
  let flow: { id: string; name: string }
  let requestId: string | null = null
  if (input.requestId) {
    const request = db
      .select()
      .from(captureRequests)
      .where(eq(captureRequests.id, input.requestId))
      .get()
    if (!request || request.participantId !== participant.id)
      throw new DomainError('Capture request not found', 404)
    if (!OPEN.includes(request.status))
      throw new DomainError(
        request.status === 'cancelled'
          ? 'This request was cancelled.'
          : `This request is already ${request.status}.`,
        409,
      )
    flow = getFlow(request.flowId)
    requestId = request.id
  } else if (input.flowId) {
    const found = getFlow(input.flowId)
    if (found.projectId !== participant.projectId) throw new DomainError('Flow not found', 404)
    flow = found
  } else if (input.flowName?.trim()) {
    flow =
      findFlowByName(participant.projectId, input.flowName) ??
      insertFlow(participant.projectId, { name: input.flowName }, null)
  } else {
    throw new DomainError('Say which flow this capture is for.')
  }

  // Not answering a request by name: answer the participant's oldest one for this flow.
  requestId ??=
    db
      .select({ id: captureRequests.id })
      .from(captureRequests)
      .where(
        and(
          eq(captureRequests.participantId, participant.id),
          eq(captureRequests.flowId, flow.id),
          eq(captureRequests.status, 'pending'),
        ),
      )
      .orderBy(asc(captureRequests.createdAt))
      .get()?.id ?? null

  const id = newId('cap')
  db.insert(captures)
    .values({
      id,
      projectId: participant.projectId,
      flowId: flow.id,
      participantId: participant.id,
      title: input.title ?? null,
      startUrl: input.startUrl ?? null,
      startedAt: input.startedAt ?? now(),
    })
    .run()
  if (requestId) setRequestStatus(requestId, 'in_progress', id)
  bus.publish({
    type: 'capture.created',
    projectId: participant.projectId,
    flowId: flow.id,
    captureId: id,
  })
  return { captureId: id, flow: { id: flow.id, name: flow.name } }
}

/**
 * ModCap 0.2 and earlier start recordings without naming a flow. Each one gets a flow of its
 * own, named after the page, which an admin can rename or move the capture out of.
 */
export function startLegacyCapture(
  participant: { id: string; projectId: string },
  input: { title?: string; startUrl?: string; startedAt?: string },
) {
  const flow = insertFlow(
    participant.projectId,
    { name: input.title?.trim() || 'Untitled flow' },
    null,
  )
  return startCapture(participant, { ...input, flowId: flow.id })
}

/** File a capture under another flow of the same project. */
export function moveCapture(captureId: string, flowId: string) {
  const capture = getCapture(captureId)
  const flow = getFlow(flowId)
  if (flow.projectId !== capture.projectId)
    throw new DomainError('That flow is in another project.', 400)
  db.update(captures).set({ flowId }).where(eq(captures.id, captureId)).run()
  for (const id of [capture.flowId, flowId])
    bus.publish({ type: 'flow.changed', projectId: capture.projectId, flowId: id })
  return getCapture(captureId)
}

const LATE_EVENT_GRACE_MS = 2 * 60_000

/** Append a batch of capture events. Idempotent per (capture, seq), so ModCap can retry safely. */
export function appendEvents(captureId: string, fromSeq: number, events: CaptureEvent[]) {
  // Accepts stragglers for a short grace period after Stop: ModCap may still be flushing its queue.
  const capture = assertWritable(captureId)

  const rows = events.map((event, i) => {
    const payload = { ...event }
    if (payload.type === 'screenshot' && payload.dataUrl) {
      payload.blobId = storeDataUrl(captureId, payload.dataUrl)
      delete payload.dataUrl
    }
    return { captureId, seq: fromSeq + i, t: event.t, type: event.type, payload }
  })

  db.transaction((tx) => {
    if (rows.length) tx.insert(captureEvents).values(rows).onConflictDoNothing().run()
    const total =
      tx
        .select({ n: count() })
        .from(captureEvents)
        .where(eq(captureEvents.captureId, captureId))
        .get()?.n ?? 0
    tx.update(captures).set({ eventCount: total }).where(eq(captures.id, captureId)).run()
  })
  bus.publish({
    type: 'capture.events',
    projectId: capture.projectId,
    captureId,
    count: rows.length,
  })
}

/* ------------------------------ requests ---------------------------- */

const requester = aliasedTable(users, 'requester')

export function listRequests(
  filter: { flowId?: string; participantId?: string; open?: boolean } = {},
) {
  return db
    .select({
      id: captureRequests.id,
      projectId: captureRequests.projectId,
      flowId: captureRequests.flowId,
      flowName: flows.name,
      flowDescription: flows.description,
      participantId: captureRequests.participantId,
      participantName: participants.name,
      participantRole: participants.role,
      note: captureRequests.note,
      status: captureRequests.status,
      captureId: captureRequests.captureId,
      requestedBy: sql<string | null>`coalesce(${requester.displayName}, ${requester.username})`,
      createdAt: captureRequests.createdAt,
      updatedAt: captureRequests.updatedAt,
    })
    .from(captureRequests)
    .innerJoin(flows, eq(flows.id, captureRequests.flowId))
    .innerJoin(participants, eq(participants.id, captureRequests.participantId))
    .leftJoin(requester, eq(requester.id, captureRequests.requestedBy))
    .where(
      and(
        filter.flowId ? eq(captureRequests.flowId, filter.flowId) : undefined,
        filter.participantId ? eq(captureRequests.participantId, filter.participantId) : undefined,
        filter.open ? inArray(captureRequests.status, OPEN) : undefined,
      ),
    )
    .orderBy(asc(captureRequests.createdAt))
    .all()
}

function getRequest(id: string) {
  const request = db.select().from(captureRequests).where(eq(captureRequests.id, id)).get()
  if (!request) throw new DomainError(`Capture request ${id} not found`, 404)
  return request
}

function setRequestStatus(id: string, status: RequestStatus, captureId?: string) {
  const request = getRequest(id)
  db.update(captureRequests)
    .set({ status, updatedAt: now(), ...(captureId ? { captureId } : {}) })
    .where(eq(captureRequests.id, id))
    .run()
  bus.publish({
    type: 'request.changed',
    projectId: request.projectId,
    flowId: request.flowId,
    participantId: request.participantId,
    requestId: id,
    status,
  })
}

/**
 * Ask participants to capture a flow. One request each; a participant who already has an
 * open request for this flow keeps that one.
 */
export function createRequests(
  flowId: string,
  input: { participantIds: string[]; note?: string | null },
  actor: Actor,
) {
  const flow = getFlow(flowId)
  const ids = [...new Set(input.participantIds)]
  const inProject = new Set(listParticipants(flow.projectId).map((p) => p.id))
  const outside = ids.filter((id) => !inProject.has(id))
  if (outside.length)
    throw new DomainError(`Not a participant in this project: ${outside.join(', ')}`, 400)
  const open = new Set(listRequests({ flowId, open: true }).map((r) => r.participantId))
  const created: string[] = []
  for (const participantId of ids) {
    if (open.has(participantId)) continue
    const id = newId('req')
    db.insert(captureRequests)
      .values({
        id,
        projectId: flow.projectId,
        flowId,
        participantId,
        note: input.note?.trim() || null,
        requestedBy: actor.userId,
      })
      .run()
    created.push(id)
    bus.publish({
      type: 'request.changed',
      projectId: flow.projectId,
      flowId,
      participantId,
      requestId: id,
      status: 'pending',
    })
  }
  return { created: created.length, requests: listRequests({ flowId }) }
}

/** An admin withdraws a request that hasn't been answered yet. */
export function cancelRequest(id: string) {
  const request = getRequest(id)
  if (!OPEN.includes(request.status))
    throw new DomainError(`This request is already ${request.status}.`, 409)
  setRequestStatus(id, 'cancelled')
}

/** The participant says no from ModCap. */
export function declineRequest(id: string, participantId: string) {
  const request = getRequest(id)
  if (request.participantId !== participantId)
    throw new DomainError('Capture request not found', 404)
  if (request.status !== 'pending')
    throw new DomainError(`This request is already ${request.status}.`, 409)
  setRequestStatus(id, 'declined')
}

/* ------------------------------ narration ---------------------------- */

const MAX_TEST_CLIP_MS = 20_000

/**
 * Store one clip of narration and transcribe it. ModCap puts the returned audio and
 * transcript events on the capture's timeline itself, so its sequence numbers stay its own.
 */
export async function addAudio(
  captureId: string,
  clip: ExtAudioRequest,
): Promise<ExtAudioResponse> {
  assertWritable(captureId)
  const buf = Buffer.from(clip.wav, 'base64')
  let pcm: Float32Array
  try {
    pcm = decodeWav(buf).pcm
  } catch (err) {
    throw new DomainError(err instanceof Error ? err.message : 'Bad audio')
  }
  const blobId = storeBlob(captureId, 'audio/wav', buf)
  try {
    const segments = await transcribe(pcm)
    if (!segments) return { blobId, segments: [], transcription: 'off' }
    return {
      blobId,
      transcription: 'ok',
      segments: segments.map((seg) => ({
        t: clip.t + seg.start,
        tEnd: clip.t + seg.end,
        text: seg.text,
      })),
    }
  } catch (err) {
    console.warn('[modfactory] transcription failed:', err)
    return { blobId, segments: [], transcription: 'failed' }
  }
}

/** Microphone test from ModCap's setup page: transcribe, store nothing. */
export async function transcribeTest(wav: string) {
  let pcm: Float32Array
  try {
    pcm = decodeWav(Buffer.from(wav, 'base64')).pcm
  } catch (err) {
    throw new DomainError(err instanceof Error ? err.message : 'Bad audio')
  }
  if (pcm.length > (MAX_TEST_CLIP_MS / 1000) * SAMPLE_RATE)
    throw new DomainError('Test clip too long')
  const segments = await transcribe(pcm)
  return segments
    ? { transcription: 'ok' as const, text: segments.map((s) => s.text).join(' ') }
    : { transcription: 'off' as const, text: '' }
}

function assertWritable(captureId: string) {
  const capture = db.select().from(captures).where(eq(captures.id, captureId)).get()
  if (!capture) throw new DomainError(`Capture ${captureId} not found`, 404)
  const inGrace =
    capture.status === 'unprocessed' &&
    !!capture.endedAt &&
    Date.now() - Date.parse(capture.endedAt) < LATE_EVENT_GRACE_MS
  if (capture.status !== 'capturing' && !inGrace)
    throw new DomainError('Capture is no longer recording', 409)
  return capture
}

/** ModCap stopped: the capture waits for an AI, and the request it answered is done. */
export function stopCapture(captureId: string, endedAt?: string) {
  const capture = db.select().from(captures).where(eq(captures.id, captureId)).get()
  if (!capture) throw new DomainError(`Capture ${captureId} not found`, 404)
  if (capture.status !== 'capturing') return
  db.update(captures)
    .set({ status: 'unprocessed', endedAt: endedAt ?? now() })
    .where(eq(captures.id, captureId))
    .run()
  const answered = db
    .select({ id: captureRequests.id })
    .from(captureRequests)
    .where(and(eq(captureRequests.captureId, captureId), eq(captureRequests.status, 'in_progress')))
    .all()
  for (const { id } of answered) setRequestStatus(id, 'captured')
  bus.publish({
    type: 'capture.updated',
    projectId: capture.projectId,
    flowId: capture.flowId,
    captureId,
    status: 'unprocessed',
  })
}

export function getCaptureEvents(
  captureId: string,
  opts: { afterSeq?: number; limit?: number; types?: string[] } = {},
) {
  return db
    .select({
      seq: captureEvents.seq,
      t: captureEvents.t,
      type: captureEvents.type,
      payload: captureEvents.payload,
    })
    .from(captureEvents)
    .where(
      and(
        eq(captureEvents.captureId, captureId),
        opts.afterSeq !== undefined ? gt(captureEvents.seq, opts.afterSeq) : undefined,
        opts.types?.length ? inArray(captureEvents.type, opts.types) : undefined,
      ),
    )
    .orderBy(asc(captureEvents.seq))
    .limit(Math.min(opts.limit ?? 200, 1000))
    .all()
}

/* ---------------------------- processing ---------------------------- */

const CLAIM_MINUTES = 30

/** Claim a capture for processing. Expired claims can be taken over. */
export function claimCapture(captureId: string, actor: Actor) {
  const capture = getCapture(captureId)
  if (capture.status === 'capturing')
    throw new DomainError('This capture is still recording. Try again when it stops.', 409)
  const claimLive = capture.claimExpiresAt && capture.claimExpiresAt > now()
  if (capture.status === 'processing' && claimLive && capture.claimedBy !== actor.userId) {
    throw new DomainError('Another developer is processing this capture right now.', 409)
  }
  const claimExpiresAt = new Date(Date.now() + CLAIM_MINUTES * 60_000).toISOString()
  db.update(captures)
    .set({
      status: capture.status === 'processed' ? 'processed' : 'processing',
      claimedBy: actor.userId,
      claimExpiresAt,
    })
    .where(eq(captures.id, captureId))
    .run()
  if (capture.status !== 'processed') {
    bus.publish({
      type: 'capture.updated',
      projectId: capture.projectId,
      flowId: capture.flowId,
      captureId,
      status: 'processing',
    })
  }
  return { ...capture, claimExpiresAt }
}

export function completeProcessing(
  captureId: string,
  input: { model: string; title?: string; summary?: string },
  actor: Actor,
) {
  const capture = getCapture(captureId)
  db.update(captures)
    .set({
      status: 'processed',
      title: input.title ?? capture.title,
      summary: input.summary ?? capture.summary,
      processedAt: now(),
      processedByModel: input.model,
      processedByUser: actor.userId,
      processedByClient: actor.client ?? null,
      claimedBy: null,
      claimExpiresAt: null,
    })
    .where(eq(captures.id, captureId))
    .run()
  bus.publish({
    type: 'capture.updated',
    projectId: capture.projectId,
    flowId: capture.flowId,
    captureId,
    status: 'processed',
  })
  return getCapture(captureId)
}

/* ------------------------------ findings ---------------------------- */

export function addFinding<K extends FindingKind>(
  input: {
    captureId: string
    kind: K
    title: string
    body?: string
    data: unknown
    eventRefs?: number[]
    model?: string
  },
  actor: Actor,
) {
  const capture = getCapture(input.captureId)
  const data = FINDING_KINDS[input.kind].parse(input.data)
  const id = newId('fnd')
  db.insert(findings)
    .values({
      id,
      projectId: capture.projectId,
      captureId: capture.id,
      kind: input.kind,
      title: input.title,
      body: input.body ?? null,
      data,
      eventRefs: input.eventRefs ?? [],
      createdByModel: input.model ?? null,
      createdByUser: actor.userId,
      createdByClient: actor.client ?? null,
    })
    .run()
  bus.publish({
    type: 'finding.created',
    projectId: capture.projectId,
    captureId: capture.id,
    findingId: id,
    kind: input.kind,
  })
  return id
}

export function listFindings(filter: {
  projectId?: string
  flowId?: string
  captureId?: string
  kind?: FindingKind
}) {
  return db
    .select()
    .from(findings)
    .where(
      and(
        filter.projectId ? eq(findings.projectId, filter.projectId) : undefined,
        filter.captureId ? eq(findings.captureId, filter.captureId) : undefined,
        // A flow's findings: those of all its captures.
        filter.flowId
          ? inArray(
              findings.captureId,
              db
                .select({ id: captures.id })
                .from(captures)
                .where(eq(captures.flowId, filter.flowId)),
            )
          : undefined,
        filter.kind ? eq(findings.kind, filter.kind) : undefined,
      ),
    )
    .orderBy(asc(findings.createdAt))
    .all()
}

/* -------------------------------- blobs ----------------------------- */

function storeDataUrl(captureId: string, dataUrl: string): string {
  const match = /^data:([\w/+.-]+);base64,(.*)$/s.exec(dataUrl)
  if (!match) throw new DomainError('Invalid data URL')
  const [, mime = 'application/octet-stream', b64 = ''] = match
  return storeBlob(captureId, mime, Buffer.from(b64, 'base64'))
}

function storeBlob(captureId: string, mime: string, buf: Buffer): string {
  const id = newId('blb')
  const ext = mime.split('/')[1]?.replace(/[^a-z0-9]/g, '') || 'bin'
  const rel = path.join(captureId, `${id}.${ext}`)
  const abs = path.join(config.dataDir, 'blobs', rel)
  fs.mkdirSync(path.dirname(abs), { recursive: true })
  fs.writeFileSync(abs, buf)
  db.insert(blobs).values({ id, captureId, mime, bytes: buf.length, path: rel }).run()
  return id
}

export function getBlob(id: string) {
  const blob = db.select().from(blobs).where(eq(blobs.id, id)).get()
  if (!blob) throw new DomainError('Blob not found', 404)
  return { ...blob, absPath: path.join(config.dataDir, 'blobs', blob.path) }
}

/* ------------------------------- danger zone ------------------------ */

function clearBlobs() {
  const dir = path.join(config.dataDir, 'blobs')
  fs.rmSync(dir, { recursive: true, force: true })
  fs.mkdirSync(dir, { recursive: true })
}

/** What's stored, for the Settings page and its confirmations. */
export function storageSummary() {
  const n = (
    table:
      | typeof projects
      | typeof participants
      | typeof flows
      | typeof captures
      | typeof findings
      | typeof users,
  ) => db.select({ n: count() }).from(table).get()?.n ?? 0
  return {
    dataDir: config.dataDir,
    projects: n(projects),
    participants: n(participants),
    flows: n(flows),
    captures: n(captures),
    findings: n(findings),
    users: n(users),
  }
}

/** Delete every project and everything under it (participants, flows, captures, findings, screenshots). Accounts and AI tokens stay. */
export function deleteAllProjectData() {
  db.transaction((tx) => {
    // Cascades to participants, flows, captures, requests, capture events, blobs rows and findings.
    tx.delete(projects).run()
  })
  clearBlobs()
}

/** Factory reset: delete everything, accounts included. The server goes back to first-run setup. */
export function factoryReset() {
  db.transaction((tx) => {
    tx.delete(projects).run()
    // Cascades to sessions and MCP tokens.
    tx.delete(users).run()
  })
  clearBlobs()
}
