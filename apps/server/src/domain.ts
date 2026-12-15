/**
 * Domain operations shared by the REST API (console, ModCap) and the MCP server (AIs).
 * Keep business rules here so both doors behave the same.
 */
import fs from 'node:fs'
import path from 'node:path'
import {
  type CaptureEvent,
  type CaptureStatus,
  FINDING_KINDS,
  type FindingKind,
  INVITE_TTL_DAYS,
  OPEN_REQUEST_STATUSES,
  type ParticipantAccess,
  type RequestStatus,
} from '@modfactory/shared'
import { aliasedTable, and, asc, count, desc, eq, gt, inArray, isNull, sql } from 'drizzle-orm'
import { config } from './config.ts'
import { db, now, schema } from './db/index.ts'
import { bus } from './lib/bus.ts'
import { hashToken } from './lib/crypto.ts'
import { emailStatus, sendEmail } from './lib/email.ts'
import { newId, newSecret } from './lib/ids.ts'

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
    readonly status: 400 | 403 | 404 | 409 | 410 | 502 = 400,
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

type ParticipantRow = typeof participants.$inferSelect

/** Where a participant's ModCap access stands: the one rule the console and ModCap share. */
export function participantAccess(
  p: Pick<
    ParticipantRow,
    'disabledAt' | 'linkedAt' | 'inviteHash' | 'inviteUsedAt' | 'inviteExpiresAt'
  >,
  at = now(),
): ParticipantAccess {
  if (p.disabledAt) return 'disabled'
  if (p.linkedAt) return 'connected'
  if (p.inviteHash && !p.inviteUsedAt)
    return p.inviteExpiresAt && p.inviteExpiresAt > at ? 'invited' : 'invite_expired'
  return 'not_invited'
}

/** What the console shows for a participant. Never the invite or token hashes. */
function publicParticipant(p: ParticipantRow) {
  return {
    id: p.id,
    projectId: p.projectId,
    name: p.name,
    role: p.role,
    email: p.email,
    access: participantAccess(p),
    invitedAt: p.invitedAt,
    inviteExpiresAt: p.inviteExpiresAt,
    inviteEmailedTo: p.inviteUsedAt ? null : p.inviteEmailedTo,
    linkedAt: p.linkedAt,
    lastSeenAt: p.lastSeenAt,
    modcapVersion: p.modcapVersion,
    disabledAt: p.disabledAt,
    createdAt: p.createdAt,
  }
}

export function listParticipants(projectId: string) {
  return db
    .select()
    .from(participants)
    .where(eq(participants.projectId, projectId))
    .orderBy(asc(participants.createdAt))
    .all()
    .map(publicParticipant)
}

export function createParticipant(
  projectId: string,
  input: { name: string; role?: string | null; email?: string | null },
) {
  getProject(projectId)
  const id = newId('ptc')
  db.insert(participants)
    .values({
      id,
      projectId,
      name: input.name,
      role: input.role || null,
      email: input.email || null,
    })
    .run()
  return publicParticipant(getParticipant(id))
}

/** Name, role and email. Changing the email doesn't touch an invite already sent. */
export function updateParticipant(
  id: string,
  input: { name?: string; role?: string | null; email?: string | null },
) {
  const participant = getParticipant(id)
  db.update(participants)
    .set({
      ...(input.name !== undefined && { name: input.name }),
      ...(input.role !== undefined && { role: input.role || null }),
      ...(input.email !== undefined && { email: input.email || null }),
    })
    .where(eq(participants.id, id))
    .run()
  changed(participant)
  return publicParticipant(getParticipant(id))
}

function getParticipant(id: string) {
  const participant = db.select().from(participants).where(eq(participants.id, id)).get()
  if (!participant) throw new DomainError(`Participant ${id} not found`, 404)
  return participant
}

const changed = (p: ParticipantRow) =>
  bus.publish({ type: 'participant.changed', projectId: p.projectId, participantId: p.id })

/** The invite, ready for the admin to send themselves (or, later, for the server to email). */
function inviteMessage(p: ParticipantRow, project: { name: string }, url: string, from: string) {
  return {
    subject: `Connect ModCap for ${project.name}`,
    text: [
      `Hi ${p.name},`,
      '',
      `I'd like you to record how you do a few tasks in ${project.name}, so we can make it better. You'll use ModCap, a Chrome extension that records your clicks, the screens you visit and what you say while you work.`,
      '',
      'Open this link in Chrome to set it up:',
      url,
      '',
      `It walks you through installing ModCap and connecting it. The link works once and expires in ${INVITE_TTL_DAYS} days.`,
      '',
      'Thanks,',
      from,
    ].join('\n'),
  }
}

const inviteUrl = (code: string) => `${config.publicUrl}/connect?code=${encodeURIComponent(code)}`

/**
 * A new one-time connect link for a participant. It replaces any earlier link, and
 * disconnects their current ModCap: inviting again is how access is reset.
 */
export function inviteParticipant(id: string, actor: Actor) {
  const participant = getParticipant(id)
  if (participant.disabledAt)
    throw new DomainError(`${participant.name} is disabled. Enable them first.`, 409)
  const code = newSecret('inv')
  const invitedAt = now()
  const inviteExpiresAt = new Date(Date.now() + INVITE_TTL_DAYS * 86_400_000).toISOString()
  db.update(participants)
    .set({
      inviteHash: hashToken(code),
      invitedAt,
      inviteExpiresAt,
      inviteUsedAt: null,
      inviteEmailedTo: null,
      extTokenHash: null,
      linkedAt: null,
    })
    .where(eq(participants.id, id))
    .run()
  changed(participant)
  const project = getProject(participant.projectId)
  const url = inviteUrl(code)
  return {
    participant: publicParticipant(getParticipant(id)),
    project: { id: project.id, name: project.name },
    url,
    code,
    expiresAt: inviteExpiresAt,
    message: inviteMessage(participant, project, url, actor.displayName),
  }
}

/**
 * Emails an invite the admin has read and maybe edited. Only for the participant's current,
 * unused link, and the message must still contain it. If the participant had no email address,
 * this one becomes theirs. A failed send leaves the link working, to send another way.
 */
export async function emailInvite(
  id: string,
  input: { code: string; to: string; subject: string; text: string },
) {
  const participant = getParticipant(id)
  const status = emailStatus()
  if (!status.configured)
    throw new DomainError("This server can't send email. Copy the invite and send it yourself.")
  const invite = findInvite(input.code)
  if (invite.state === 'unknown' || invite.participant.id !== id)
    throw new DomainError(
      'This link was replaced by a newer invite. Close this and invite them again.',
      409,
    )
  if (invite.state === 'used')
    throw new DomainError(`${participant.name} already connected ModCap with this link.`, 409)
  if (invite.state === 'expired')
    throw new DomainError('This link has expired. Close this and invite them again.', 410)
  if (invite.state === 'disabled') throw new DomainError(`${participant.name} is disabled.`, 409)
  const url = inviteUrl(input.code)
  if (!input.text.includes(url))
    throw new DomainError(`Keep the connect link in the message: ${url}`)
  try {
    await sendEmail({ to: input.to, subject: input.subject, text: input.text })
  } catch (err) {
    console.error(`Invite email to participant ${id} failed:`, err)
    throw new DomainError(`The email wasn't sent: ${(err as Error).message}`, 502)
  }
  db.update(participants)
    .set({ inviteEmailedTo: input.to, email: participant.email ?? input.to })
    .where(eq(participants.id, id))
    .run()
  changed(participant)
  return publicParticipant(getParticipant(id))
}

/** Checks the mail settings by sending a short email. */
export async function sendTestEmail(to: string) {
  try {
    await sendEmail({
      to,
      subject: 'ModFactory test email',
      text: [
        `This is a test email from the ModFactory server at ${config.publicUrl}.`,
        '',
        'It arrived, so this server can email participants their invites.',
      ].join('\n'),
    })
  } catch (err) {
    throw new DomainError(`The email wasn't sent: ${(err as Error).message}`, 502)
  }
}

/** What a connect link leads to, without using it up: for the /connect page. */
export function findInvite(code: string) {
  const participant = db
    .select()
    .from(participants)
    .where(eq(participants.inviteHash, hashToken(code.trim())))
    .get()
  if (!participant) return { state: 'unknown' as const }
  const project = getProject(participant.projectId)
  const state = participant.disabledAt
    ? ('disabled' as const)
    : participant.inviteUsedAt
      ? ('used' as const)
      : !participant.inviteExpiresAt || participant.inviteExpiresAt <= now()
        ? ('expired' as const)
        : ('ok' as const)
  return { state, participant, project }
}

export const INVITE_PROBLEM = {
  unknown: ["This link isn't valid. Ask your ModFactory admin for a new one.", 404],
  used: [
    "This link was already used. If that wasn't you, ask your ModFactory admin for a new one.",
    409,
  ],
  expired: ['This link has expired. Ask your ModFactory admin for a new one.', 410],
  disabled: ['Your access was turned off. Ask your ModFactory admin.', 403],
} as const

/** ModCap trades a connect link for its access token. The link works once. */
export function redeemInvite(code: string, modcapVersion: string | null) {
  const invite = findInvite(code)
  if (invite.state !== 'ok') {
    const [message, status] = INVITE_PROBLEM[invite.state]
    throw new DomainError(message, status)
  }
  const { participant, project } = invite
  const token = newSecret('ext')
  const at = now()
  db.update(participants)
    .set({
      inviteUsedAt: at,
      extTokenHash: hashToken(token),
      linkedAt: at,
      lastSeenAt: at,
      modcapVersion,
    })
    .where(eq(participants.id, participant.id))
    .run()
  bus.publish({ type: 'participant.linked', projectId: project.id, participantId: participant.id })
  return { token, participant, project }
}

/**
 * Turn off a participant's access without losing their work: ModCap stops, their link stops
 * working and open requests are cancelled. Their captures and findings stay.
 */
export function disableParticipant(id: string) {
  const participant = getParticipant(id)
  if (participant.disabledAt) return
  db.update(participants)
    .set({ disabledAt: now(), extTokenHash: null, linkedAt: null })
    .where(eq(participants.id, id))
    .run()
  for (const request of listRequests({ participantId: id, open: true }))
    setRequestStatus(request.id, 'cancelled')
  changed(participant)
}

/** Back to "not invited": an old link stays dead, so they need a new one. */
export function enableParticipant(id: string) {
  const participant = getParticipant(id)
  if (!participant.disabledAt) return
  db.update(participants)
    .set({
      disabledAt: null,
      inviteHash: null,
      invitedAt: null,
      inviteExpiresAt: null,
      inviteUsedAt: null,
      inviteEmailedTo: null,
    })
    .where(eq(participants.id, id))
    .run()
  changed(participant)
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
      tags: flows.tags,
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

export const TAG_LIMITS = { length: 40, perFlow: 20 }

/**
 * Tags as stored: trimmed, inner spaces collapsed, one of each (ignoring case). A tag the project
 * already uses keeps the project's spelling, so "billing" files under "Billing".
 */
export function normalizeTags(projectId: string, tags: string[]): string[] {
  const known = new Map<string, string>()
  for (const row of db
    .select({ tags: flows.tags })
    .from(flows)
    .where(eq(flows.projectId, projectId))
    .all())
    for (const tag of row.tags) known.set(tag.toLowerCase(), tag)
  const out = new Map<string, string>()
  for (const raw of tags) {
    const tag = raw.replace(/\s+/g, ' ').trim().slice(0, TAG_LIMITS.length).trim()
    if (!tag) continue
    const key = tag.toLowerCase()
    if (!out.has(key)) out.set(key, known.get(key) ?? tag)
  }
  if (out.size > TAG_LIMITS.perFlow)
    throw new DomainError(`A flow can have at most ${TAG_LIMITS.perFlow} tags.`, 400)
  return [...out.values()]
}

export function updateFlow(
  id: string,
  input: { name?: string; description?: string | null; tags?: string[] },
) {
  const flow = getFlow(id)
  if (input.name !== undefined) assertNameFree(flow.projectId, input.name, id)
  db.update(flows)
    .set({
      ...(input.name !== undefined ? { name: input.name.trim() } : {}),
      ...(input.description !== undefined
        ? { description: input.description?.trim() || null }
        : {}),
      ...(input.tags !== undefined ? { tags: normalizeTags(flow.projectId, input.tags) } : {}),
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
      name: captures.name,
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
/**
 * An admin names a capture, say "Player has unpaid fees" or "Bug: save reloads the list". Empty
 * clears it, and the capture goes back to being known by who recorded it and when.
 */
export function renameCapture(captureId: string, name: string | null) {
  const capture = getCapture(captureId)
  const clean = name?.replace(/\s+/g, ' ').trim().slice(0, 200).trim() || null
  db.update(captures).set({ name: clean }).where(eq(captures.id, captureId)).run()
  bus.publish({
    type: 'capture.updated',
    projectId: capture.projectId,
    flowId: capture.flowId,
    captureId,
    status: capture.status,
  })
  return getCapture(captureId)
}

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
  const inProject = new Map(listParticipants(flow.projectId).map((p) => [p.id, p]))
  const outside = ids.filter((id) => !inProject.has(id))
  if (outside.length)
    throw new DomainError(`Not a participant in this project: ${outside.join(', ')}`, 400)
  const inactive = ids.flatMap((id) => {
    const p = inProject.get(id)
    return p?.disabledAt ? [p.name] : []
  })
  if (inactive.length)
    throw new DomainError(`Disabled, so they can't be asked: ${inactive.join(', ')}`, 400)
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

/**
 * ModFactory keeps what participants said as text only. Servers from before that stored their
 * voice too: delete those recordings (files and timeline entries). Once they're gone this is a
 * single lookup in the blobs table.
 */
export function deleteVoiceRecordings(): number {
  const clips = db
    .select({ id: blobs.id, path: blobs.path })
    .from(blobs)
    .where(sql`${blobs.mime} like 'audio/%'`)
    .all()
  if (!clips.length) return 0
  db.transaction((tx) => {
    tx.delete(captureEvents).where(eq(captureEvents.type, 'audio')).run()
    tx.delete(blobs)
      .where(
        inArray(
          blobs.id,
          clips.map((c) => c.id),
        ),
      )
      .run()
  })
  for (const c of clips) fs.rmSync(path.join(config.dataDir, 'blobs', c.path), { force: true })
  return clips.length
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
