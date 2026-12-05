/**
 * Domain operations shared by the REST API (console, ModCap) and the MCP server (AIs).
 * Keep business rules here so both doors behave the same.
 */
import fs from 'node:fs'
import path from 'node:path'
import {
  type CaptureEvent,
  type ExtAudioRequest,
  type ExtAudioResponse,
  FINDING_KINDS,
  type FindingKind,
  type FlowStatus,
} from '@modfactory/shared'
import { and, asc, count, desc, eq, gt, inArray, isNull, sql } from 'drizzle-orm'
import { config } from './config.ts'
import { db, now, schema } from './db/index.ts'
import { bus } from './lib/bus.ts'
import { newId, newParticipantCode } from './lib/ids.ts'
import { decodeWav, SAMPLE_RATE, transcribe } from './lib/transcribe.ts'

const { projects, participants, flows, flowEvents, findings, blobs, users } = schema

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
    .select({ projectId: flows.projectId, n: count().as('n') })
    .from(flows)
    .groupBy(flows.projectId)
    .as('fc')
  return db
    .select({
      id: projects.id,
      name: projects.name,
      targetUrl: projects.targetUrl,
      description: projects.description,
      createdAt: projects.createdAt,
      flowCount: sql<number>`coalesce(${flowCounts.n}, 0)`,
    })
    .from(projects)
    .leftJoin(flowCounts, eq(flowCounts.projectId, projects.id))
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
  const byStatus = db
    .select({ status: flows.status, n: count() })
    .from(flows)
    .groupBy(flows.status)
    .all()
  const flowCounts = { capturing: 0, unprocessed: 0, processing: 0, processed: 0 }
  for (const row of byStatus) flowCounts[row.status] = row.n
  return { projectCount, flowCounts }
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
  const flow = participant
    ? db
        .select({
          id: flows.id,
          status: flows.status,
          eventCount: flows.eventCount,
          startedAt: flows.startedAt,
          processedByModel: flows.processedByModel,
        })
        .from(flows)
        .where(eq(flows.participantId, participant.id))
        .orderBy(desc(flows.startedAt))
        .limit(1)
        .get()
    : undefined
  const latestFlow = flow
    ? {
        ...flow,
        findingCount:
          db.select({ n: count() }).from(findings).where(eq(findings.flowId, flow.id)).get()?.n ??
          0,
      }
    : null
  return { ai, project, participant, latestFlow }
}

/* ------------------------------- flows ------------------------------ */

export function listFlows(
  filter: { projectId?: string; status?: FlowStatus; limit?: number } = {},
) {
  const where = and(
    filter.projectId ? eq(flows.projectId, filter.projectId) : undefined,
    filter.status ? eq(flows.status, filter.status) : undefined,
  )
  return db
    .select({
      id: flows.id,
      projectId: flows.projectId,
      projectName: projects.name,
      title: flows.title,
      status: flows.status,
      eventCount: flows.eventCount,
      startedAt: flows.startedAt,
      endedAt: flows.endedAt,
      processedAt: flows.processedAt,
      processedByModel: flows.processedByModel,
      participantId: flows.participantId,
      participantName: participants.name,
      participantRole: participants.role,
    })
    .from(flows)
    .innerJoin(participants, eq(participants.id, flows.participantId))
    .innerJoin(projects, eq(projects.id, flows.projectId))
    .where(where)
    .orderBy(desc(flows.startedAt))
    .limit(filter.limit ?? 100)
    .all()
}

export function getFlow(id: string) {
  const row = db
    .select({
      flow: flows,
      participant: { id: participants.id, name: participants.name, role: participants.role },
      project: { id: projects.id, name: projects.name, targetUrl: projects.targetUrl },
      processedBy: { id: users.id, displayName: users.displayName, username: users.username },
    })
    .from(flows)
    .innerJoin(participants, eq(participants.id, flows.participantId))
    .innerJoin(projects, eq(projects.id, flows.projectId))
    .leftJoin(users, eq(users.id, flows.processedByUser))
    .where(eq(flows.id, id))
    .get()
  if (!row) throw new DomainError(`Flow ${id} not found`, 404)
  return {
    ...row.flow,
    participant: row.participant,
    project: row.project,
    processedBy: row.processedBy,
  }
}

export function startFlow(
  participant: { id: string; projectId: string },
  input: { title?: string; startUrl?: string; startedAt?: string },
) {
  const id = newId('flw')
  db.insert(flows)
    .values({
      id,
      projectId: participant.projectId,
      participantId: participant.id,
      title: input.title ?? null,
      startUrl: input.startUrl ?? null,
      startedAt: input.startedAt ?? now(),
    })
    .run()
  bus.publish({ type: 'flow.created', projectId: participant.projectId, flowId: id })
  return id
}

const LATE_EVENT_GRACE_MS = 2 * 60_000

/** Append a batch of capture events. Idempotent per (flow, seq), so ModCap can retry safely. */
export function appendEvents(flowId: string, fromSeq: number, events: CaptureEvent[]) {
  // Accepts stragglers for a short grace period after Stop: ModCap may still be flushing its queue.
  const flow = assertWritable(flowId)

  const rows = events.map((event, i) => {
    const payload = { ...event }
    if (payload.type === 'screenshot' && payload.dataUrl) {
      payload.blobId = storeDataUrl(flowId, payload.dataUrl)
      delete payload.dataUrl
    }
    return { flowId, seq: fromSeq + i, t: event.t, type: event.type, payload }
  })

  db.transaction((tx) => {
    if (rows.length) tx.insert(flowEvents).values(rows).onConflictDoNothing().run()
    const total =
      tx.select({ n: count() }).from(flowEvents).where(eq(flowEvents.flowId, flowId)).get()?.n ?? 0
    tx.update(flows).set({ eventCount: total }).where(eq(flows.id, flowId)).run()
  })
  bus.publish({ type: 'flow.events', projectId: flow.projectId, flowId, count: rows.length })
}

/* ------------------------------ narration ---------------------------- */

const MAX_TEST_CLIP_MS = 20_000

/**
 * Store one clip of narration and transcribe it. ModCap puts the returned audio and
 * transcript events on the flow's timeline itself, so its sequence numbers stay its own.
 */
export async function addAudio(flowId: string, clip: ExtAudioRequest): Promise<ExtAudioResponse> {
  assertWritable(flowId)
  const buf = Buffer.from(clip.wav, 'base64')
  let pcm: Float32Array
  try {
    pcm = decodeWav(buf).pcm
  } catch (err) {
    throw new DomainError(err instanceof Error ? err.message : 'Bad audio')
  }
  const blobId = storeBlob(flowId, 'audio/wav', buf)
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

function assertWritable(flowId: string) {
  const flow = db.select().from(flows).where(eq(flows.id, flowId)).get()
  if (!flow) throw new DomainError(`Flow ${flowId} not found`, 404)
  const inGrace =
    flow.status === 'unprocessed' &&
    !!flow.endedAt &&
    Date.now() - Date.parse(flow.endedAt) < LATE_EVENT_GRACE_MS
  if (flow.status !== 'capturing' && !inGrace)
    throw new DomainError('Flow is no longer capturing', 409)
  return flow
}

export function stopFlow(flowId: string, endedAt?: string) {
  const flow = db.select().from(flows).where(eq(flows.id, flowId)).get()
  if (!flow) throw new DomainError(`Flow ${flowId} not found`, 404)
  if (flow.status !== 'capturing') return
  db.update(flows)
    .set({ status: 'unprocessed', endedAt: endedAt ?? now() })
    .where(eq(flows.id, flowId))
    .run()
  bus.publish({ type: 'flow.updated', projectId: flow.projectId, flowId, status: 'unprocessed' })
}

export function getFlowEvents(
  flowId: string,
  opts: { afterSeq?: number; limit?: number; types?: string[] } = {},
) {
  return db
    .select({
      seq: flowEvents.seq,
      t: flowEvents.t,
      type: flowEvents.type,
      payload: flowEvents.payload,
    })
    .from(flowEvents)
    .where(
      and(
        eq(flowEvents.flowId, flowId),
        opts.afterSeq !== undefined ? gt(flowEvents.seq, opts.afterSeq) : undefined,
        opts.types?.length ? inArray(flowEvents.type, opts.types) : undefined,
      ),
    )
    .orderBy(asc(flowEvents.seq))
    .limit(Math.min(opts.limit ?? 200, 1000))
    .all()
}

/* ---------------------------- processing ---------------------------- */

const CLAIM_MINUTES = 30

/** Claim a flow for processing. Expired claims can be taken over. */
export function claimFlow(flowId: string, actor: Actor) {
  const flow = getFlow(flowId)
  if (flow.status === 'capturing')
    throw new DomainError('Flow is still being captured. Try again when it stops.', 409)
  const claimLive = flow.claimExpiresAt && flow.claimExpiresAt > now()
  if (flow.status === 'processing' && claimLive && flow.claimedBy !== actor.userId) {
    throw new DomainError('Another developer is processing this flow right now.', 409)
  }
  const claimExpiresAt = new Date(Date.now() + CLAIM_MINUTES * 60_000).toISOString()
  db.update(flows)
    .set({
      status: flow.status === 'processed' ? 'processed' : 'processing',
      claimedBy: actor.userId,
      claimExpiresAt,
    })
    .where(eq(flows.id, flowId))
    .run()
  if (flow.status !== 'processed') {
    bus.publish({ type: 'flow.updated', projectId: flow.projectId, flowId, status: 'processing' })
  }
  return { ...flow, claimExpiresAt }
}

export function completeProcessing(
  flowId: string,
  input: { model: string; title?: string; summary?: string },
  actor: Actor,
) {
  const flow = getFlow(flowId)
  db.update(flows)
    .set({
      status: 'processed',
      title: input.title ?? flow.title,
      summary: input.summary ?? flow.summary,
      processedAt: now(),
      processedByModel: input.model,
      processedByUser: actor.userId,
      processedByClient: actor.client ?? null,
      claimedBy: null,
      claimExpiresAt: null,
    })
    .where(eq(flows.id, flowId))
    .run()
  bus.publish({ type: 'flow.updated', projectId: flow.projectId, flowId, status: 'processed' })
  return getFlow(flowId)
}

/* ------------------------------ findings ---------------------------- */

export function addFinding<K extends FindingKind>(
  input: {
    flowId: string
    kind: K
    title: string
    body?: string
    data: unknown
    eventRefs?: number[]
    model?: string
  },
  actor: Actor,
) {
  const flow = getFlow(input.flowId)
  const data = FINDING_KINDS[input.kind].parse(input.data)
  const id = newId('fnd')
  db.insert(findings)
    .values({
      id,
      projectId: flow.projectId,
      flowId: flow.id,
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
    projectId: flow.projectId,
    flowId: flow.id,
    findingId: id,
    kind: input.kind,
  })
  return id
}

export function listFindings(filter: { projectId?: string; flowId?: string; kind?: FindingKind }) {
  return db
    .select()
    .from(findings)
    .where(
      and(
        filter.projectId ? eq(findings.projectId, filter.projectId) : undefined,
        filter.flowId ? eq(findings.flowId, filter.flowId) : undefined,
        filter.kind ? eq(findings.kind, filter.kind) : undefined,
      ),
    )
    .orderBy(asc(findings.createdAt))
    .all()
}

/* -------------------------------- blobs ----------------------------- */

function storeDataUrl(flowId: string, dataUrl: string): string {
  const match = /^data:([\w/+.-]+);base64,(.*)$/s.exec(dataUrl)
  if (!match) throw new DomainError('Invalid data URL')
  const [, mime = 'application/octet-stream', b64 = ''] = match
  return storeBlob(flowId, mime, Buffer.from(b64, 'base64'))
}

function storeBlob(flowId: string, mime: string, buf: Buffer): string {
  const id = newId('blb')
  const ext = mime.split('/')[1]?.replace(/[^a-z0-9]/g, '') || 'bin'
  const rel = path.join(flowId, `${id}.${ext}`)
  const abs = path.join(config.dataDir, 'blobs', rel)
  fs.mkdirSync(path.dirname(abs), { recursive: true })
  fs.writeFileSync(abs, buf)
  db.insert(blobs).values({ id, flowId, mime, bytes: buf.length, path: rel }).run()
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
    table: typeof projects | typeof participants | typeof flows | typeof findings | typeof users,
  ) => db.select({ n: count() }).from(table).get()?.n ?? 0
  return {
    dataDir: config.dataDir,
    projects: n(projects),
    participants: n(participants),
    flows: n(flows),
    findings: n(findings),
    users: n(users),
  }
}

/** Delete every project and everything under it (participants, flows, findings, screenshots). Accounts and AI tokens stay. */
export function deleteAllProjectData() {
  db.transaction((tx) => {
    // Cascades to participants, flows, flow events, blobs rows and findings.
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
