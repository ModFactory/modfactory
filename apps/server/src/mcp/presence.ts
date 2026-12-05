/**
 * Tracks which AI clients are connected, so the console can show a developer's AI
 * going green the moment it first calls ModFactory.
 */
import { eq } from 'drizzle-orm'
import { db, now, schema } from '../db/index.ts'
import { bus } from '../lib/bus.ts'

const PUBLISH_EVERY_MS = 5_000
const lastPublished = new Map<string, { at: number; client: string | null }>()

/**
 * The client's name and version arrive only in the MCP initialize request
 * (params.clientInfo). Peek at the body without consuming it.
 */
export async function clientFromRequest(req: Request): Promise<string | null> {
  if (req.method !== 'POST') return null
  try {
    const body = (await req.clone().json()) as {
      method?: string
      params?: { clientInfo?: { name?: string; version?: string } }
    }
    const info = body?.method === 'initialize' ? body.params?.clientInfo : undefined
    if (!info?.name) return null
    return `${info.name}${info.version ? ` ${info.version}` : ''}`.slice(0, 200)
  } catch {
    return null
  }
}

/**
 * Record a call on this token, and tell open consoles (throttled).
 * Returns the best-known client name for attribution.
 */
export function recordMcpUse(
  userId: string,
  tokenId: string,
  client: string | null,
): string | null {
  const at = now()
  db.update(schema.mcpTokens)
    .set(client ? { lastUsedAt: at, lastClient: client } : { lastUsedAt: at })
    .where(eq(schema.mcpTokens.id, tokenId))
    .run()

  const prev = lastPublished.get(tokenId)
  if (prev && Date.now() - prev.at < PUBLISH_EVERY_MS && (!client || client === prev.client))
    return prev.client
  const known =
    client ??
    prev?.client ??
    db
      .select({ c: schema.mcpTokens.lastClient })
      .from(schema.mcpTokens)
      .where(eq(schema.mcpTokens.id, tokenId))
      .get()?.c ??
    null
  lastPublished.set(tokenId, { at: Date.now(), client: known })
  bus.publish({ type: 'ai.seen', userId, tokenId, client: known, at })
  return known
}
