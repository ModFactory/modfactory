/**
 * Tiny in-memory fixed-window rate limiter. Good enough for a single node;
 * swap for a shared store if ModFactory ever runs as several instances.
 */
export function rateLimiter(opts: { limit: number; windowMs: number }) {
  const hits = new Map<string, { count: number; resetAt: number }>()
  return (key: string): boolean => {
    const now = Date.now()
    const entry = hits.get(key)
    if (!entry || entry.resetAt <= now) {
      hits.set(key, { count: 1, resetAt: now + opts.windowMs })
      if (hits.size > 10_000) for (const [k, v] of hits) if (v.resetAt <= now) hits.delete(k)
      return true
    }
    entry.count++
    return entry.count <= opts.limit
  }
}
