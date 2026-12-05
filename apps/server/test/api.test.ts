import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { beforeAll, describe, expect, it } from 'vitest'

// Isolated data dir per test run; must be set before the server modules load.
process.env.MODFACTORY_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'modfactory-test-'))
process.env.MODFACTORY_LOG = '0'
process.env.MODFACTORY_TRANSCRIBE = '0'

const { runMigrations } = await import('../src/db/index.ts')
const { createApp } = await import('../src/http/app.ts')
runMigrations()
const app = createApp()
const { setTranscriberForTests, decodeWav } = await import('../src/lib/transcribe.ts')

/** A WAV of `ms` milliseconds of a quiet tone, the shape ModCap uploads. */
function wav(ms: number) {
  const n = Math.round((ms / 1000) * 16000)
  const buf = Buffer.alloc(44 + n * 2)
  buf.write('RIFF', 0)
  buf.writeUInt32LE(36 + n * 2, 4)
  buf.write('WAVEfmt ', 8)
  buf.writeUInt32LE(16, 16)
  buf.writeUInt16LE(1, 20)
  buf.writeUInt16LE(1, 22)
  buf.writeUInt32LE(16000, 24)
  buf.writeUInt32LE(32000, 28)
  buf.writeUInt16LE(2, 32)
  buf.writeUInt16LE(16, 34)
  buf.write('data', 36)
  buf.writeUInt32LE(n * 2, 40)
  for (let i = 0; i < n; i++) buf.writeInt16LE(Math.round(Math.sin(i / 10) * 3000), 44 + i * 2)
  return buf.toString('base64')
}

const json = (body: unknown, headers: Record<string, string> = {}) => ({
  method: 'POST',
  headers: { 'content-type': 'application/json', ...headers },
  body: JSON.stringify(body),
})

describe('participant link → capture → MCP processing', () => {
  let cookie = ''
  let code = ''
  let extToken = ''
  let flowId = ''

  beforeAll(async () => {
    // app.request() has no socket, so setup's localhost check needs a real connection;
    // create the owner directly instead.
    const { db, schema } = await import('../src/db/index.ts')
    const { hashPassword } = await import('../src/lib/crypto.ts')
    db.insert(schema.users)
      .values({
        id: 'usr_test',
        username: 'admin',
        displayName: 'Test Admin',
        passwordHash: await hashPassword('password123'),
        role: 'owner',
      })
      .run()
    const login = await app.request(
      '/api/auth/login',
      json({ username: 'admin', password: 'password123' }),
    )
    expect(login.status).toBe(200)
    cookie = login.headers.get('set-cookie')?.split(';')[0] ?? ''
  })

  it('starts onboarding with nothing set up', async () => {
    const res = await app.request('/api/onboarding', { headers: { cookie } })
    expect(await res.json()).toEqual({
      ai: null,
      project: null,
      participant: null,
      latestFlow: null,
    })
  })

  it('creates a project and participant with a 6-digit code', async () => {
    const p = await (
      await app.request('/api/projects', json({ name: 'Customer Maintenance' }, { cookie }))
    ).json()
    const res = await app.request(
      `/api/projects/${p.project.id}/participants`,
      json({ name: 'Susan', role: 'AP' }, { cookie }),
    )
    const body = await res.json()
    code = body.participant.code
    expect(code).toMatch(/^\d{6}$/)
    expect(body.connectUrl).toContain(`/connect?code=${code}`)
  })

  it('links ModCap with the code and records a flow', async () => {
    const link = await (await app.request('/api/ext/link', json({ code }))).json()
    extToken = link.token
    expect(link.participant.name).toBe('Susan')
    const auth = { authorization: `Bearer ${extToken}` }

    flowId = (await (await app.request('/api/ext/flows', json({}, auth))).json()).flowId
    const events = [
      { t: 0, type: 'navigation', url: 'https://legacy95.modfactory.dev/' },
      { t: 900, type: 'transcript', text: 'I always forget which folder' },
    ]
    expect(
      (await app.request(`/api/ext/flows/${flowId}/events`, json({ fromSeq: 0, events }, auth)))
        .status,
    ).toBe(200)
    // Retrying the same batch is a no-op.
    await app.request(`/api/ext/flows/${flowId}/events`, json({ fromSeq: 0, events }, auth))
    await app.request(`/api/ext/flows/${flowId}/stop`, json({}, auth))

    const flow = await (await app.request(`/api/flows/${flowId}`, { headers: { cookie } })).json()
    expect(flow.flow.status).toBe('unprocessed')
    expect(flow.flow.eventCount).toBe(2)

    // The wizard resumes from this: linked participant, their latest flow.
    const ob = await (await app.request('/api/onboarding', { headers: { cookie } })).json()
    expect(ob.participant.linkedAt).toBeTruthy()
    expect(ob.latestFlow).toMatchObject({ id: flowId, status: 'unprocessed', eventCount: 2 })
  })

  it('accepts straggler events shortly after stop', async () => {
    const auth = { authorization: `Bearer ${extToken}` }
    const late = [{ t: 5000, type: 'marker', label: 'late' }]
    const res = await app.request(
      `/api/ext/flows/${flowId}/events`,
      json({ fromSeq: 2, events: late }, auth),
    )
    expect(res.status).toBe(200)
  })

  it('rejects MCP calls without a token', async () => {
    const res = await app.request('/mcp', json({ jsonrpc: '2.0', id: 1, method: 'tools/list' }))
    expect(res.status).toBe(401)
  })

  it('lets an AI process the flow over MCP, with attribution', async () => {
    const { token } = await (
      await app.request('/api/tokens', json({ name: 'test' }, { cookie }))
    ).json()
    const call = async (name: string, args: Record<string, unknown>) => {
      const res = await app.request(
        '/mcp',
        json(
          { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } },
          { authorization: `Bearer ${token}`, accept: 'application/json, text/event-stream' },
        ),
      )
      const body = await res.json()
      return { isError: !!body.result?.isError, data: JSON.parse(body.result.content[0].text) }
    }

    // First contact: initialize carries clientInfo, which the console shows as the AI's name.
    const init = await app.request(
      '/mcp',
      json(
        {
          jsonrpc: '2.0',
          id: 0,
          method: 'initialize',
          params: {
            protocolVersion: '2025-06-18',
            capabilities: {},
            clientInfo: { name: 'test-client', version: '9.9' },
          },
        },
        { authorization: `Bearer ${token}`, accept: 'application/json, text/event-stream' },
      ),
    )
    expect(init.status).toBe(200)
    const hello = await call('hello', {})
    expect(hello.data.hello).toContain('Test Admin')
    expect(hello.data.client).toBe('test-client 9.9')
    expect(hello.data.flows.unprocessed).toBe(1)
    const ob = await (await app.request('/api/onboarding', { headers: { cookie } })).json()
    expect(ob.ai).toMatchObject({ client: 'test-client 9.9' })
    expect(ob.ai.lastUsedAt).toBeTruthy()

    const started = await call('start_processing', { flowId })
    expect(started.data.instructions).toContain('Processing a ModFactory flow')
    expect(started.data.transcript).toHaveLength(1)

    const pain = await call('add_pain_point', {
      flowId,
      title: 'Hard to find the invoices folder',
      severity: 'high',
      eventRefs: [1],
      model: 'Test Model',
    })
    expect(pain.data.id).toMatch(/^fnd_/)

    const done = await call('complete_processing', {
      flowId,
      model: 'Test Model',
      title: 'Create invoice',
      summary: 'Test.',
    })
    expect(done.data.processed).toContain('by Test Model, run by Test Admin')
    const after = await (await app.request('/api/onboarding', { headers: { cookie } })).json()
    expect(after.latestFlow).toMatchObject({
      status: 'processed',
      findingCount: 1,
      processedByModel: 'Test Model',
    })
  })

  it('stores narration clips and returns transcript segments on the flow timeline', async () => {
    const auth = { authorization: `Bearer ${extToken}` }
    const start = await app.request(
      '/api/ext/flows',
      json({ startUrl: 'https://legacy.test/' }, auth),
    )
    const voiceFlow = (await start.json()).flowId as string

    // Transcription off: audio is still stored.
    let res = await app.request(
      `/api/ext/flows/${voiceFlow}/audio`,
      json({ t: 4000, durationMs: 2000, wav: wav(2000) }, auth),
    )
    expect(res.status).toBe(200)
    expect(await res.json()).toMatchObject({ transcription: 'off', segments: [] })

    setTranscriberForTests(async (pcm) => {
      expect(pcm.length).toBe(32000)
      return [{ start: 200, end: 1800, text: 'This tree view is where I find invoices.' }]
    })
    res = await app.request(
      `/api/ext/flows/${voiceFlow}/audio`,
      json({ t: 9000, durationMs: 2000, wav: wav(2000) }, auth),
    )
    const body = await res.json()
    expect(body).toMatchObject({
      transcription: 'ok',
      segments: [{ t: 9200, tEnd: 10800, text: 'This tree view is where I find invoices.' }],
    })
    const blob = await app.request(`/api/blobs/${body.blobId}`, { headers: { cookie } })
    expect(blob.headers.get('content-type')).toBe('audio/wav')
    expect(decodeWav(Buffer.from(await blob.arrayBuffer())).pcm.length).toBe(32000)

    const test = await app.request('/api/ext/transcribe', json({ wav: wav(2000) }, auth))
    expect(await test.json()).toEqual({
      transcription: 'ok',
      text: 'This tree view is where I find invoices.',
    })
    setTranscriberForTests(null)

    // Not someone else's flow, not garbage.
    expect(
      (
        await app.request(
          `/api/ext/flows/${voiceFlow}/audio`,
          json({ t: 0, durationMs: 1, wav: 'AAAA' }, auth),
        )
      ).status,
    ).toBe(400)
    await app.request(`/api/ext/flows/${voiceFlow}/stop`, json({}, auth))
  })

  it('danger zone: guards, then deletes project data, then resets everything', async () => {
    const reset = (body: Record<string, string>) =>
      app.request('/api/admin/reset', json(body, { cookie }))

    expect(
      (await reset({ scope: 'everything', password: 'password123', confirm: 'yes' })).status,
    ).toBe(400)
    expect(
      (await reset({ scope: 'everything', password: 'nope', confirm: 'reset modfactory' })).status,
    ).toBe(403)

    expect(
      (
        await reset({
          scope: 'project-data',
          password: 'password123',
          confirm: 'delete project data',
        })
      ).status,
    ).toBe(200)
    const storage = await (await app.request('/api/admin/storage', { headers: { cookie } })).json()
    expect(storage).toMatchObject({ projects: 0, flows: 0, findings: 0, users: 1 })
    // Still signed in; the old ModCap link no longer works.
    expect((await app.request('/api/auth/me', { headers: { cookie } })).status).toBe(200)
    expect(
      (await app.request('/api/ext/me', { headers: { authorization: `Bearer ${extToken}` } }))
        .status,
    ).toBe(401)

    expect(
      (await reset({ scope: 'everything', password: 'password123', confirm: 'Reset ModFactory' }))
        .status,
    ).toBe(200)
    expect(await (await app.request('/api/setup')).json()).toMatchObject({ needsSetup: true })
    expect((await app.request('/api/auth/me', { headers: { cookie } })).status).toBe(401)
  })
})
