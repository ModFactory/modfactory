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

describe('healthz', () => {
  it('says it is ModFactory and which data folder it uses, without the path', async () => {
    const { config } = await import('../src/config.ts')
    const { instanceId } = await import('../../../scripts/launch.mjs')
    const body = await (await app.request('/healthz')).json()
    expect(body).toMatchObject({ ok: true, app: 'modfactory', instance: config.instanceId })
    // npm start computes the same id to tell whether a running server uses its data.
    expect(instanceId(config.dataDir)).toBe(config.instanceId)
    expect(JSON.stringify(body)).not.toContain(config.dataDir)
  })
})

describe('flows, capture requests, captures → MCP processing', () => {
  let cookie = ''
  let projectId = ''
  let code = ''
  let rajCode = ''
  let extToken = ''
  let flowId = ''
  let captureId = ''
  const ext = () => ({ authorization: `Bearer ${extToken}` })
  const get = async (path: string, headers: Record<string, string> = { cookie }) =>
    (await app.request(path, { headers })).json()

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
    expect(await get('/api/onboarding')).toEqual({
      ai: null,
      project: null,
      participant: null,
      latestCapture: null,
    })
  })

  it('creates a project and participants with 6-digit codes', async () => {
    const p = await (
      await app.request('/api/projects', json({ name: 'Customer Maintenance' }, { cookie }))
    ).json()
    projectId = p.project.id
    const add = async (name: string, role: string) =>
      (
        await app.request(
          `/api/projects/${projectId}/participants`,
          json({ name, role }, { cookie }),
        )
      ).json()
    const susan = await add('Susan', 'AP')
    code = susan.participant.code
    expect(code).toMatch(/^\d{6}$/)
    expect(susan.connectUrl).toContain(`/connect?code=${code}`)
    rajCode = (await add('Raj', 'Sales')).participant.code
  })

  it('creates a flow; names are unique per project, ignoring case', async () => {
    const res = await app.request(
      `/api/projects/${projectId}/flows`,
      json({ name: 'Add Customer', description: 'A new customer, from the phone' }, { cookie }),
    )
    expect(res.status).toBe(201)
    flowId = (await res.json()).flow.id
    expect(flowId).toMatch(/^flw_/)
    const dupe = await app.request(
      `/api/projects/${projectId}/flows`,
      json({ name: ' add customer ' }, { cookie }),
    )
    expect(dupe.status).toBe(409)
    expect((await get(`/api/projects/${projectId}`)).flows).toMatchObject([
      { id: flowId, name: 'Add Customer', captureCount: 0, openRequestCount: 0 },
    ])
  })

  it('asks participants to capture a flow, once each', async () => {
    const { participants } = await get(`/api/projects/${projectId}`)
    const ids = participants.map((p: { id: string }) => p.id)
    const ask = () =>
      app.request(
        `/api/flows/${flowId}/requests`,
        json({ participantIds: ids, note: 'Start from the Customers screen' }, { cookie }),
      )
    const first = await (await ask()).json()
    expect(first.created).toBe(2)
    expect(first.requests).toMatchObject([
      { participantName: 'Susan', status: 'pending', requestedBy: 'Test Admin' },
      { participantName: 'Raj', status: 'pending' },
    ])
    // Asking again while they're open doesn't pile up requests.
    expect((await (await ask()).json()).created).toBe(0)
    // Only this project's participants.
    const stranger = await app.request(
      `/api/flows/${flowId}/requests`,
      json({ participantIds: ['ptc_nope'] }, { cookie }),
    )
    expect(stranger.status).toBe(400)
  })

  it('links ModCap, which sees the request and the flows to pick from', async () => {
    const link = await (await app.request('/api/ext/link', json({ code }))).json()
    extToken = link.token
    expect(link.participant.name).toBe('Susan')
    const { requests } = await get('/api/ext/requests', ext())
    expect(requests).toMatchObject([
      {
        flow: { id: flowId, name: 'Add Customer', description: 'A new customer, from the phone' },
        note: 'Start from the Customers screen',
        status: 'pending',
        requestedBy: 'Test Admin',
      },
    ])
    expect((await get('/api/ext/flows', ext())).flows).toEqual([
      { id: flowId, name: 'Add Customer', description: 'A new customer, from the phone' },
    ])
  })

  it('captures the flow for the request: in progress, then captured', async () => {
    const [request] = (await get('/api/ext/requests', ext())).requests
    const start = await app.request(
      '/api/ext/captures',
      json({ requestId: request.id, startUrl: 'https://legacy95.modfactory.dev/' }, ext()),
    )
    expect(start.status).toBe(201)
    const started = await start.json()
    captureId = started.captureId
    expect(captureId).toMatch(/^cap_/)
    expect(started.flow).toEqual({ id: flowId, name: 'Add Customer' })
    expect((await get('/api/ext/requests', ext())).requests[0].status).toBe('in_progress')

    const events = [
      { t: 0, type: 'navigation', url: 'https://legacy95.modfactory.dev/' },
      { t: 900, type: 'transcript', text: 'I always forget which folder' },
    ]
    const send = () =>
      app.request(`/api/ext/captures/${captureId}/events`, json({ fromSeq: 0, events }, ext()))
    expect((await send()).status).toBe(200)
    // Retrying the same batch is a no-op.
    await send()
    await app.request(`/api/ext/captures/${captureId}/stop`, json({}, ext()))

    const { capture } = await get(`/api/captures/${captureId}`)
    expect(capture).toMatchObject({
      status: 'unprocessed',
      eventCount: 2,
      flow: { id: flowId, name: 'Add Customer' },
      request: { note: 'Start from the Customers screen' },
    })
    // Done: ModCap no longer counts it.
    expect((await get('/api/ext/requests', ext())).requests).toEqual([])
    const flow = await get(`/api/flows/${flowId}`)
    expect(flow.captures).toMatchObject([{ id: captureId, participantName: 'Susan' }])
    expect(flow.requests).toMatchObject([
      { participantName: 'Susan', status: 'captured', captureId },
      { participantName: 'Raj', status: 'pending' },
    ])

    // The wizard resumes from this: linked participant, their latest capture.
    const ob = await get('/api/onboarding')
    expect(ob.participant.linkedAt).toBeTruthy()
    expect(ob.latestCapture).toMatchObject({ id: captureId, status: 'unprocessed', eventCount: 2 })
  })

  it('accepts straggler events shortly after stop', async () => {
    const late = [{ t: 5000, type: 'marker', label: 'late' }]
    const res = await app.request(
      `/api/ext/captures/${captureId}/events`,
      json({ fromSeq: 2, events: late }, ext()),
    )
    expect(res.status).toBe(200)
  })

  it('lets a participant decline, and an admin cancel', async () => {
    const raj = await (await app.request('/api/ext/link', json({ code: rajCode }))).json()
    const auth = { authorization: `Bearer ${raj.token}` }
    const [request] = (await get('/api/ext/requests', auth)).requests
    expect(
      (await app.request(`/api/ext/requests/${request.id}/decline`, json({}, auth))).status,
    ).toBe(200)
    expect((await get('/api/ext/requests', auth)).requests).toEqual([])
    // Not twice, and not someone else's.
    expect(
      (await app.request(`/api/ext/requests/${request.id}/decline`, json({}, auth))).status,
    ).toBe(409)
    expect(
      (await app.request(`/api/ext/requests/${request.id}/decline`, json({}, ext()))).status,
    ).toBe(404)

    // Ask again, then withdraw it.
    const again = await (
      await app.request(
        `/api/flows/${flowId}/requests`,
        json({ participantIds: [raj.participant.id] }, { cookie }),
      )
    ).json()
    expect(again.created).toBe(1)
    const reopened = again.requests.find(
      (r: { participantId: string; status: string }) =>
        r.participantId === raj.participant.id && r.status === 'pending',
    )
    expect(
      (await app.request(`/api/requests/${reopened.id}/cancel`, json({}, { cookie }))).status,
    ).toBe(200)
    expect((await get('/api/ext/requests', auth)).requests).toEqual([])
    expect(
      (await app.request(`/api/requests/${reopened.id}/cancel`, json({}, { cookie }))).status,
    ).toBe(409)
  })

  it('files captures without a request under a picked or named flow', async () => {
    const start = async (body: Record<string, unknown>) => {
      const res = await app.request('/api/ext/captures', json(body, ext()))
      const out = await res.json()
      if (res.ok) await app.request(`/api/ext/captures/${out.captureId}/stop`, json({}, ext()))
      return { status: res.status, ...out }
    }
    // Naming an existing flow, in any case, files it there.
    expect((await start({ flowName: 'add CUSTOMER' })).flow.id).toBe(flowId)
    // A new name makes a new flow.
    const named = await start({ flowName: 'Close month' })
    expect(named.flow.id).not.toBe(flowId)
    expect(named.flow.name).toBe('Close month')
    // Something must say which flow.
    expect((await start({ startUrl: 'https://x.test/' })).status).toBe(400)
    expect((await start({ flowId: 'flw_nope' })).status).toBe(404)

    // Picking a flow answers the participant's open request for it.
    const { participants } = await get(`/api/projects/${projectId}`)
    const susan = participants.find((p: { name: string }) => p.name === 'Susan')
    await app.request(
      `/api/flows/${flowId}/requests`,
      json({ participantIds: [susan.id] }, { cookie }),
    )
    const picked = await app.request('/api/ext/captures', json({ flowId }, ext()))
    const pickedId = (await picked.json()).captureId
    expect((await get('/api/ext/requests', ext())).requests[0]).toMatchObject({
      status: 'in_progress',
    })
    await app.request(`/api/ext/captures/${pickedId}/stop`, json({}, ext()))
    expect((await get('/api/ext/requests', ext())).requests).toEqual([])
  })

  it('still records from ModCap 0.2, which calls a capture a flow', async () => {
    const res = await app.request(
      '/api/ext/flows',
      json({ title: 'Legacy95 - Customers', startUrl: 'https://legacy95.modfactory.dev/' }, ext()),
    )
    expect(res.status).toBe(201)
    const legacyId = (await res.json()).flowId
    expect(legacyId).toMatch(/^cap_/)
    const events = [{ t: 0, type: 'marker', label: 'Flow started' }]
    expect(
      (await app.request(`/api/ext/flows/${legacyId}/events`, json({ fromSeq: 0, events }, ext())))
        .status,
    ).toBe(200)
    // A recording started before the upgrade still holds its old flw_ id.
    const oldId = `flw_${legacyId.slice(4)}`
    expect(
      (
        await app.request(
          `/api/ext/flows/${oldId}/events`,
          json({ fromSeq: 1, events: [{ t: 10, type: 'marker', label: 'x' }] }, ext()),
        )
      ).status,
    ).toBe(200)
    await app.request(`/api/ext/flows/${legacyId}/stop`, json({}, ext()))
    const { capture } = await get(`/api/captures/${legacyId}`)
    expect(capture).toMatchObject({ status: 'unprocessed', eventCount: 2 })
    // It gets a flow of its own, named after the page.
    expect(capture.flow.name).toBe('Legacy95 - Customers')
    expect(capture.flow.id).not.toBe(flowId)
  })

  it('moves a capture to another flow, and deletes only empty flows', async () => {
    const { flows, captures } = await get(`/api/projects/${projectId}`)
    const legacy = captures.find((c: { flowName: string }) => c.flowName === 'Legacy95 - Customers')
    const legacyFlow = flows.find((f: { name: string }) => f.name === 'Legacy95 - Customers')
    expect(
      (await app.request(`/api/flows/${legacyFlow.id}`, { method: 'DELETE', headers: { cookie } }))
        .status,
    ).toBe(409)
    const moved = await app.request(`/api/captures/${legacy.id}/move`, json({ flowId }, { cookie }))
    expect((await moved.json()).capture.flow.id).toBe(flowId)
    expect(
      (await app.request(`/api/flows/${legacyFlow.id}`, { method: 'DELETE', headers: { cookie } }))
        .status,
    ).toBe(200)
    const renamed = await app.request(`/api/flows/${flowId}`, {
      method: 'PATCH',
      headers: { cookie, 'content-type': 'application/json' },
      body: JSON.stringify({ name: 'Add a customer' }),
    })
    expect((await renamed.json()).flow.name).toBe('Add a customer')
  })

  it('lists projects with their flow and capture counts', async () => {
    const { flows, captures } = await get(`/api/projects/${projectId}`)
    const { projects } = await get('/api/projects')
    expect(projects).toEqual([
      expect.objectContaining({
        id: projectId,
        flowCount: flows.length,
        captureCount: captures.length,
      }),
    ])
  })

  it('rejects MCP calls without a token', async () => {
    const res = await app.request('/mcp', json({ jsonrpc: '2.0', id: 1, method: 'tools/list' }))
    expect(res.status).toBe(401)
  })

  it('lets an AI process a capture over MCP, with attribution', async () => {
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
      const text = body.result.content[0].text
      return {
        isError: !!body.result?.isError,
        text,
        data: body.result?.isError ? null : JSON.parse(text),
      }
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
    expect(hello.data.captures.unprocessed).toBe(5)
    const ob = await get('/api/onboarding')
    expect(ob.ai).toMatchObject({ client: 'test-client 9.9' })
    expect(ob.ai.lastUsedAt).toBeTruthy()

    const flows = await call('list_flows', { projectId })
    expect(flows.data.find((f: { id: string }) => f.id === flowId)).toMatchObject({
      name: 'Add a customer',
      captureCount: 4,
      unprocessedCount: 4,
    })
    const flow = await call('get_flow', { flowId })
    expect(flow.data.captures).toHaveLength(4)
    expect(flow.data.hint).toContain('start_processing')

    // A flow id where a capture id belongs gets a pointer, not just "not found".
    const wrong = await call('start_processing', { captureId: flowId })
    expect(wrong.isError).toBe(true)
    expect(wrong.text).toContain('is a flow, not a capture')

    const started = await call('start_processing', { captureId })
    expect(started.data.instructions).toContain('Processing a ModFactory capture')
    expect(started.data.capture.flow.name).toBe('Add a customer')
    expect(started.data.capture.request.note).toBe('Start from the Customers screen')
    expect(started.data.transcript).toHaveLength(1)

    const pain = await call('add_pain_point', {
      captureId,
      title: 'Hard to find the invoices folder',
      severity: 'high',
      eventRefs: [1],
      model: 'Test Model',
    })
    expect(pain.data.id).toMatch(/^fnd_/)
    expect((await call('list_findings', { flowId })).data).toHaveLength(1)

    const done = await call('complete_processing', {
      captureId,
      model: 'Test Model',
      title: 'Create invoice',
      summary: 'Test.',
    })
    expect(done.data.processed).toContain('by Test Model, run by Test Admin')
    const flowsAfter = await get(`/api/flows?projectId=${projectId}`)
    expect(flowsAfter.flows.find((f: { id: string }) => f.id === flowId)).toMatchObject({
      processedCount: 1,
    })
  })

  it('stores narration clips and returns transcript segments on the capture timeline', async () => {
    const auth = ext()
    const start = await app.request(
      '/api/ext/captures',
      json({ flowId, startUrl: 'https://legacy.test/' }, auth),
    )
    const voice = (await start.json()).captureId as string

    // Transcription off: audio is still stored.
    let res = await app.request(
      `/api/ext/captures/${voice}/audio`,
      json({ t: 4000, durationMs: 2000, wav: wav(2000) }, auth),
    )
    expect(res.status).toBe(200)
    expect(await res.json()).toMatchObject({ transcription: 'off', segments: [] })

    setTranscriberForTests(async (pcm) => {
      expect(pcm.length).toBe(32000)
      return [{ start: 200, end: 1800, text: 'This tree view is where I find invoices.' }]
    })
    res = await app.request(
      `/api/ext/captures/${voice}/audio`,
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
    expect(blob.headers.get('accept-ranges')).toBe('bytes')

    // Ranges, so the browser's audio player can jump to a narration line.
    const size = 44 + 32000 * 2
    const part = await app.request(`/api/blobs/${body.blobId}`, {
      headers: { cookie, range: 'bytes=100-199' },
    })
    expect(part.status).toBe(206)
    expect(part.headers.get('content-range')).toBe(`bytes 100-199/${size}`)
    expect((await part.arrayBuffer()).byteLength).toBe(100)
    const tail = await app.request(`/api/blobs/${body.blobId}`, {
      headers: { cookie, range: 'bytes=-10' },
    })
    expect(tail.headers.get('content-range')).toBe(`bytes ${size - 10}-${size - 1}/${size}`)
    const open = await app.request(`/api/blobs/${body.blobId}`, {
      headers: { cookie, range: `bytes=${size - 4}-` },
    })
    expect((await open.arrayBuffer()).byteLength).toBe(4)
    const past = await app.request(`/api/blobs/${body.blobId}`, {
      headers: { cookie, range: `bytes=${size}-` },
    })
    expect(past.status).toBe(416)

    const test = await app.request('/api/ext/transcribe', json({ wav: wav(2000) }, auth))
    expect(await test.json()).toEqual({
      transcription: 'ok',
      text: 'This tree view is where I find invoices.',
    })
    setTranscriberForTests(null)

    // Not garbage.
    expect(
      (
        await app.request(
          `/api/ext/captures/${voice}/audio`,
          json({ t: 0, durationMs: 1, wav: 'AAAA' }, auth),
        )
      ).status,
    ).toBe(400)
    await app.request(`/api/ext/captures/${voice}/stop`, json({}, auth))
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
    const storage = await get('/api/admin/storage')
    expect(storage).toMatchObject({ projects: 0, flows: 0, captures: 0, findings: 0, users: 1 })
    // Still signed in; the old ModCap link no longer works.
    expect((await app.request('/api/auth/me', { headers: { cookie } })).status).toBe(200)
    expect((await app.request('/api/ext/me', { headers: ext() })).status).toBe(401)

    expect(
      (await reset({ scope: 'everything', password: 'password123', confirm: 'Reset ModFactory' }))
        .status,
    ).toBe(200)
    expect(await (await app.request('/api/setup')).json()).toMatchObject({ needsSetup: true })
    expect((await app.request('/api/auth/me', { headers: { cookie } })).status).toBe(401)
  })
})
