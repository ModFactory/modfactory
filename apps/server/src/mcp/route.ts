import { WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js'
import { Hono } from 'hono'
import { cors } from 'hono/cors'
import { config } from '../config.ts'
import { bearer, userFromMcpToken } from '../http/auth.ts'
import { clientFromRequest, recordMcpUse } from './presence.ts'
import { createMcpServer } from './server.ts'

export const mcp = new Hono()

mcp.use(
  '*',
  cors({
    origin: '*',
    allowHeaders: ['authorization', 'content-type', 'mcp-protocol-version', 'mcp-session-id'],
    exposeHeaders: ['mcp-session-id'],
  }),
)

/** Stateless Streamable HTTP: one server and transport per request. */
mcp.all('/', async (c) => {
  const auth = userFromMcpToken(bearer(c))
  if (!auth) {
    return c.json(
      {
        error: 'unauthorized',
        message: `Add a ModFactory token to your MCP client: open ${config.publicUrl}/connect-ai to create one.`,
      },
      401,
    )
  }
  const client = recordMcpUse(auth.user.id, auth.tokenId, await clientFromRequest(c.req.raw))
  const server = createMcpServer(auth.user, client ?? c.req.header('user-agent'))
  const transport = new WebStandardStreamableHTTPServerTransport({
    sessionIdGenerator: undefined,
    enableJsonResponse: true,
  })
  await server.connect(transport)
  return transport.handleRequest(c.req.raw)
})
