import { sql } from 'drizzle-orm'
import { index, integer, sqliteTable, text, uniqueIndex } from 'drizzle-orm/sqlite-core'

const createdAt = (column = 'created_at') =>
  text(column).notNull().default(sql`(strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))`)

export const users = sqliteTable('users', {
  id: text('id').primaryKey(),
  username: text('username').notNull().unique(),
  displayName: text('display_name'),
  passwordHash: text('password_hash').notNull(),
  role: text('role', { enum: ['owner', 'admin', 'member'] })
    .notNull()
    .default('member'),
  createdAt: createdAt(),
})

export const sessions = sqliteTable('sessions', {
  tokenHash: text('token_hash').primaryKey(),
  userId: text('user_id')
    .notNull()
    .references(() => users.id, { onDelete: 'cascade' }),
  expiresAt: text('expires_at').notNull(),
  createdAt: createdAt(),
})

/** Personal access tokens a developer pastes into their AI client's MCP config. */
export const mcpTokens = sqliteTable('mcp_tokens', {
  id: text('id').primaryKey(),
  userId: text('user_id')
    .notNull()
    .references(() => users.id, { onDelete: 'cascade' }),
  name: text('name').notNull(),
  tokenHash: text('token_hash').notNull().unique(),
  lastUsedAt: text('last_used_at'),
  /** AI client last seen with this token, from MCP clientInfo, e.g. "claude-code 2.3.1". */
  lastClient: text('last_client'),
  revokedAt: text('revoked_at'),
  createdAt: createdAt(),
})

export const projects = sqliteTable('projects', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  targetUrl: text('target_url'),
  description: text('description'),
  createdBy: text('created_by').references(() => users.id),
  createdAt: createdAt(),
})

export const participants = sqliteTable(
  'participants',
  {
    id: text('id').primaryKey(),
    projectId: text('project_id')
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    role: text('role'),
    /** Optional. Where their invite goes, or who the copied invite is addressed to. */
    email: text('email'),
    /** Hash of the one-time secret in their connect link. Kept after use, to say "already used". */
    inviteHash: text('invite_hash').unique(),
    invitedAt: text('invited_at'),
    inviteExpiresAt: text('invite_expires_at'),
    inviteUsedAt: text('invite_used_at'),
    /** Where the current invite was emailed, if this server sent it. */
    inviteEmailedTo: text('invite_emailed_to'),
    /** Hash of the bearer token ModCap received when it linked. */
    extTokenHash: text('ext_token_hash').unique(),
    linkedAt: text('linked_at'),
    lastSeenAt: text('last_seen_at'),
    modcapVersion: text('modcap_version'),
    /**
     * Set when an admin disables them: no ModCap access, no requests; their captures stay.
     * The column kept the name it had when this was called "deactivated".
     */
    disabledAt: text('deactivated_at'),
    createdAt: createdAt(),
  },
  (t) => [index('participants_project_idx').on(t.projectId)],
)

/** A named business task in a project, e.g. "Add Customer". Participants capture it. */
export const flows = sqliteTable(
  'flows',
  {
    id: text('id').primaryKey(),
    projectId: text('project_id')
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    description: text('description'),
    /** Labels to sort and filter flows by, typed freely. The project's tags are its flows' tags. */
    tags: text('tags', { mode: 'json' }).$type<string[]>().notNull().default(sql`'[]'`),
    createdBy: text('created_by').references(() => users.id, { onDelete: 'set null' }),
    createdAt: createdAt(),
  },
  (t) => [index('flows_project_idx').on(t.projectId)],
)

/** One participant's recording of a flow: clicks, screens, network calls and narration. */
export const captures = sqliteTable(
  'captures',
  {
    id: text('id').primaryKey(),
    projectId: text('project_id')
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    flowId: text('flow_id')
      .notNull()
      .references(() => flows.id, { onDelete: 'cascade' }),
    participantId: text('participant_id')
      .notNull()
      .references(() => participants.id, { onDelete: 'cascade' }),
    /** A person's name for it, such as an exception case or a bug demo. The AI never sets it. */
    name: text('name'),
    /** The AI's one-line description, written when it processes the capture. */
    title: text('title'),
    summary: text('summary'),
    status: text('status', { enum: ['capturing', 'unprocessed', 'processing', 'processed'] })
      .notNull()
      .default('capturing'),
    startUrl: text('start_url'),
    eventCount: integer('event_count').notNull().default(0),
    startedAt: text('started_at').notNull(),
    endedAt: text('ended_at'),
    /** Processing claim, so two developers' AIs do not process the same capture at once. */
    claimedBy: text('claimed_by').references(() => users.id),
    claimExpiresAt: text('claim_expires_at'),
    processedAt: text('processed_at'),
    processedByModel: text('processed_by_model'),
    processedByUser: text('processed_by_user').references(() => users.id),
    processedByClient: text('processed_by_client'),
    createdAt: createdAt(),
  },
  (t) => [
    index('captures_project_idx').on(t.projectId, t.status),
    index('captures_flow_idx').on(t.flowId),
  ],
)

/** An admin asking a participant to capture a flow. ModCap shows the open ones. */
export const captureRequests = sqliteTable(
  'capture_requests',
  {
    id: text('id').primaryKey(),
    projectId: text('project_id')
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    flowId: text('flow_id')
      .notNull()
      .references(() => flows.id, { onDelete: 'cascade' }),
    participantId: text('participant_id')
      .notNull()
      .references(() => participants.id, { onDelete: 'cascade' }),
    note: text('note'),
    status: text('status', {
      enum: ['pending', 'in_progress', 'captured', 'declined', 'cancelled'],
    })
      .notNull()
      .default('pending'),
    /** The capture that answered it, once recording starts. */
    captureId: text('capture_id').references(() => captures.id, { onDelete: 'set null' }),
    requestedBy: text('requested_by').references(() => users.id, { onDelete: 'set null' }),
    createdAt: createdAt(),
    updatedAt: createdAt('updated_at'),
  },
  (t) => [
    index('capture_requests_participant_idx').on(t.participantId, t.status),
    index('capture_requests_flow_idx').on(t.flowId),
  ],
)

export const captureEvents = sqliteTable(
  'capture_events',
  {
    captureId: text('capture_id')
      .notNull()
      .references(() => captures.id, { onDelete: 'cascade' }),
    seq: integer('seq').notNull(),
    t: integer('t').notNull(),
    type: text('type').notNull(),
    /** Full CaptureEvent JSON (validated by @modfactory/shared on the way in). */
    payload: text('payload', { mode: 'json' }).notNull(),
  },
  (t) => [
    uniqueIndex('capture_events_pk').on(t.captureId, t.seq),
    index('capture_events_type_idx').on(t.captureId, t.type),
  ],
)

export const blobs = sqliteTable('blobs', {
  id: text('id').primaryKey(),
  captureId: text('capture_id').references(() => captures.id, { onDelete: 'cascade' }),
  mime: text('mime').notNull(),
  bytes: integer('bytes').notNull(),
  /** Path relative to <dataDir>/blobs. */
  path: text('path').notNull(),
  createdAt: createdAt(),
})

/** Everything a developer's AI writes back: steps, use cases, rules, pain points, specs... */
export const findings = sqliteTable(
  'findings',
  {
    id: text('id').primaryKey(),
    projectId: text('project_id')
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    captureId: text('capture_id').references(() => captures.id, { onDelete: 'cascade' }),
    kind: text('kind').notNull(),
    title: text('title').notNull(),
    body: text('body'),
    data: text('data', { mode: 'json' }).notNull(),
    eventRefs: text('event_refs', { mode: 'json' }).$type<number[]>().notNull().default(sql`'[]'`),
    createdByModel: text('created_by_model'),
    createdByUser: text('created_by_user').references(() => users.id),
    createdByClient: text('created_by_client'),
    createdAt: createdAt(),
  },
  (t) => [
    index('findings_capture_idx').on(t.captureId, t.kind),
    index('findings_project_idx').on(t.projectId, t.kind),
  ],
)

export type User = typeof users.$inferSelect
export type Project = typeof projects.$inferSelect
export type Participant = typeof participants.$inferSelect
export type Flow = typeof flows.$inferSelect
export type Capture = typeof captures.$inferSelect
export type CaptureRequest = typeof captureRequests.$inferSelect
export type Finding = typeof findings.$inferSelect
