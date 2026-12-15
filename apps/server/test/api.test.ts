import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { beforeAll, describe, expect, it } from 'vitest'

// Isolated data dir per test run; must be set before the server modules load.
process.env.MODFACTORY_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'modfactory-test-'))
process.env.MODFACTORY_LOG = '0'

const { runMigrations } = await import('../src/db/index.ts')
const { createApp } = await import('../src/http/app.ts')
runMigrations()
const app = createApp()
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
  const invite_ = async (participantId: string) =>
    (await app.request(`/api/participants/${participantId}/invite`, json({}, { cookie }))).json()
  const access = async (participantId: string) =>
    (await get(`/api/projects/${projectId}`)).participants.find(
      (p: { id: string }) => p.id === participantId,
    )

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

  it('creates a project and participants, and invites them with one-time links', async () => {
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
    const susan = (await add('Susan', 'AP')).participant
    expect(susan.access).toBe('not_invited')
    const invite = await invite_(susan.id)
    code = invite.code
    expect(code).toMatch(/^mfinv_[0-9A-Za-z]{32}$/)
    expect(invite.url).toContain(`/connect?code=${code}`)
    expect(invite.message.subject).toBe('Connect ModCap for Customer Maintenance')
    expect(invite.message.text).toContain('Hi Susan,')
    expect(invite.message.text).toContain(invite.url)
    expect(invite.message.text).toContain('Test Admin')
    expect(invite.participant.access).toBe('invited')
    // The console never sees the secret again, only that an invite is out.
    const listed = await get(`/api/projects/${projectId}`)
    expect(JSON.stringify(listed)).not.toContain(code)
    rajCode = (await invite_((await add('Raj', 'Sales')).participant.id)).code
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

  it('tags flows: trimmed, one of each, in the spelling the project already uses', async () => {
    const tag = (id: string, tags: unknown) =>
      app.request(`/api/flows/${id}`, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json', cookie },
        body: JSON.stringify({ tags }),
      })
    let res = await tag(flowId, ['  Billing ', 'month  end', 'billing', ''])
    expect(res.status).toBe(200)
    expect((await res.json()).flow.tags).toEqual(['Billing', 'month end'])
    // A second flow reuses the project's spelling.
    const other = (
      await (
        await app.request(
          `/api/projects/${projectId}/flows`,
          json({ name: 'Tag test' }, { cookie }),
        )
      ).json()
    ).flow.id
    res = await tag(other, ['BILLING', 'Customers'])
    expect((await res.json()).flow.tags).toEqual(['Billing', 'Customers'])
    const { flows } = await get(`/api/projects/${projectId}`)
    expect(flows.map((f: { tags: string[] }) => f.tags)).toEqual([
      ['Billing', 'month end'],
      ['Billing', 'Customers'],
    ])
    expect(
      (
        await tag(
          other,
          Array.from({ length: 21 }, (_, i) => `t${i}`),
        )
      ).status,
    ).toBe(400)
    expect((await tag(other, 'Billing')).status).toBe(400)
    // Renaming keeps the tags; then the test flow goes (it has no captures).
    expect((await get(`/api/flows/${flowId}`)).flow.tags).toEqual(['Billing', 'month end'])
    expect(
      (await app.request(`/api/flows/${other}`, { method: 'DELETE', headers: { cookie } })).status,
    ).toBe(200)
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

  it('connect links work once, expire, and inviting again resets access', async () => {
    const lee = (
      await (
        await app.request(
          `/api/projects/${projectId}/participants`,
          json({ name: 'Lee', email: 'lee@example.com' }, { cookie }),
        )
      ).json()
    ).participant
    expect(lee.email).toBe('lee@example.com')
    const first = await invite_(lee.id)
    // Opening the page doesn't use the link up: only ModCap's Connect does.
    const page = await (await app.request(`/connect?code=${first.code}`)).text()
    expect(page).toContain('Lee')
    const linked = await app.request('/api/ext/link', json({ code: first.code }))
    expect(linked.status).toBe(200)
    const auth = { authorization: `Bearer ${(await linked.json()).token}` }
    expect((await access(lee.id)).access).toBe('connected')
    // Once only.
    const again = await app.request('/api/ext/link', json({ code: first.code }))
    expect(again.status).toBe(409)
    expect((await again.json()).error).toContain('already used')
    expect(await (await app.request(`/connect?code=${first.code}`)).text()).toContain(
      'already used',
    )
    // Inviting again disconnects the current ModCap at once; the old link stays dead.
    const second = await invite_(lee.id)
    expect((await app.request('/api/ext/me', { headers: auth })).status).toBe(401)
    expect((await access(lee.id)).access).toBe('invited')
    expect((await app.request('/api/ext/link', json({ code: first.code }))).status).toBe(404)
    // Links expire.
    const { db, schema } = await import('../src/db/index.ts')
    const { eq } = await import('drizzle-orm')
    db.update(schema.participants)
      .set({ inviteExpiresAt: new Date(Date.now() - 1000).toISOString() })
      .where(eq(schema.participants.id, lee.id))
      .run()
    expect((await access(lee.id)).access).toBe('invite_expired')
    const expired = await app.request('/api/ext/link', json({ code: second.code }))
    expect(expired.status).toBe(410)
    expect((await app.request('/api/ext/link', json({ code: 'mfinv_nope' }))).status).toBe(404)
  })

  it('emails an invite only when the admin sends it, as they edited it', async () => {
    const { setTestSender } = await import('../src/lib/email.ts')
    const addP = async (body: object) =>
      (
        await (
          await app.request(`/api/projects/${projectId}/participants`, json(body, { cookie }))
        ).json()
      ).participant
    const ana = await addP({ name: 'Ana', email: 'ana@example.com' })
    const ben = await addP({ name: 'Ben' })
    const send = (participantId: string, body: object) =>
      app.request(`/api/participants/${participantId}/invite/email`, json(body, { cookie }))
    const draft = (invite: { code: string; message: { subject: string; text: string } }) => ({
      code: invite.code,
      to: 'ana@example.com',
      subject: invite.message.subject,
      text: invite.message.text,
    })

    // No SMTP: the admin sends it themselves.
    expect(await get('/api/email')).toEqual({ configured: false, problem: null })
    const first = await invite_(ana.id)
    expect((await send(ana.id, draft(first))).status).toBe(400)

    const sent: { to: string; from: string; subject: string; text: string }[] = []
    setTestSender(async (m) => {
      sent.push(m)
    })
    try {
      expect(await get('/api/email')).toMatchObject({ configured: true })
      // Inviting doesn't send anything by itself.
      const invite = await invite_(ana.id)
      expect(sent).toHaveLength(0)
      expect(invite.email).toBeUndefined()

      // The admin's edits go out as written.
      const text = `Hi Ana, quick favour from me.\n\n${invite.url}\n\nCheers`
      const ok = await send(ana.id, { ...draft(invite), subject: 'Help us with Acme', text })
      expect(ok.status).toBe(200)
      expect((await ok.json()).participant.inviteEmailedTo).toBe('ana@example.com')
      expect(sent).toEqual([
        expect.objectContaining({ to: 'ana@example.com', subject: 'Help us with Acme', text }),
      ])
      expect(await access(ana.id)).toMatchObject({
        access: 'invited',
        inviteEmailedTo: 'ana@example.com',
      })

      // The message has to keep the link, and only the current link can be sent.
      const noLink = await send(ana.id, { ...draft(invite), text: 'Hi Ana' })
      expect(noLink.status).toBe(400)
      expect((await noLink.json()).error).toContain(invite.url)
      expect((await send(ana.id, draft(first))).status).toBe(409)
      expect((await send(ben.id, draft(invite))).status).toBe(409)

      // A participant without an address gets the one the admin typed.
      const benInvite = await invite_(ben.id)
      expect((await send(ben.id, { ...draft(benInvite), to: 'ben@example.com' })).status).toBe(200)
      expect(await access(ben.id)).toMatchObject({
        email: 'ben@example.com',
        inviteEmailedTo: 'ben@example.com',
      })

      // Editing a participant.
      const patched = await app.request(`/api/participants/${ben.id}`, {
        ...json({ role: 'Billing' }, { cookie }),
        method: 'PATCH',
      })
      expect((await patched.json()).participant).toMatchObject({ name: 'Ben', role: 'Billing' })
      expect(
        (
          await app.request(`/api/participants/${ben.id}`, {
            ...json({ email: 'not an email' }, { cookie }),
            method: 'PATCH',
          })
        ).status,
      ).toBe(400)

      // The test email from Settings.
      const test = await app.request(
        '/api/admin/email/test',
        json({ to: 'me@example.com' }, { cookie }),
      )
      expect(test.status).toBe(200)
      expect(sent.at(-1)).toMatchObject({ to: 'me@example.com', subject: 'ModFactory test email' })

      // The mail server refuses: the admin sees why, and the link still works.
      setTestSender(async () => {
        throw new Error('535 Authentication failed')
      })
      const again = await invite_(ana.id)
      const failed = await send(ana.id, draft(again))
      expect(failed.status).toBe(502)
      expect((await failed.json()).error).toContain('535 Authentication failed')
      expect((await access(ana.id)).inviteEmailedTo).toBeNull()
      expect((await app.request('/api/ext/link', json({ code: again.code }))).status).toBe(200)
      // Once ModCap connected with it, the link can't be emailed.
      setTestSender(async () => {})
      expect((await send(ana.id, draft(again))).status).toBe(409)
      const badTest = await app.request(
        '/api/admin/email/test',
        json({ to: 'not an email' }, { cookie }),
      )
      expect(badTest.status).toBe(400)
    } finally {
      setTestSender()
    }
  })

  it('disables a participant without losing their captures, and enables them again', async () => {
    const kim = (
      await (
        await app.request(
          `/api/projects/${projectId}/participants`,
          json({ name: 'Kim', role: 'Billing' }, { cookie }),
        )
      ).json()
    ).participant
    // A flow of its own, so the counts the later tests check stay the same.
    const renew = (
      await (
        await app.request(
          `/api/projects/${projectId}/flows`,
          json({ name: 'Renew contract' }, { cookie }),
        )
      ).json()
    ).flow.id
    const { code: kimCode } = await invite_(kim.id)
    const linked = await (await app.request('/api/ext/link', json({ code: kimCode }))).json()
    const auth = { authorization: `Bearer ${linked.token}` }
    const started = await (
      await app.request('/api/ext/captures', json({ flowId: renew }, auth))
    ).json()
    await app.request(`/api/ext/captures/${started.captureId}/stop`, json({}, auth))
    const ask = () =>
      app.request(`/api/flows/${renew}/requests`, json({ participantIds: [kim.id] }, { cookie }))
    expect((await (await ask()).json()).created).toBe(1)

    expect(
      (await app.request(`/api/participants/${kim.id}/disable`, json({}, { cookie }))).status,
    ).toBe(200)
    expect(await access(kim.id)).toMatchObject({
      access: 'disabled',
      disabledAt: expect.any(String),
      linkedAt: null,
    })
    // ModCap stops, the link says why, open requests are cancelled, and no new ones.
    expect((await app.request('/api/ext/requests', { headers: auth })).status).toBe(401)
    expect(await (await app.request(`/connect?code=${kimCode}`)).text()).toContain('turned off')
    const { requests } = await get(`/api/flows/${renew}`)
    expect(
      requests.filter((r: { participantId: string }) => r.participantId === kim.id),
    ).toMatchObject([{ status: 'cancelled' }])
    expect((await ask()).status).toBe(400)
    expect(
      (await app.request(`/api/participants/${kim.id}/invite`, json({}, { cookie }))).status,
    ).toBe(409)
    // Their capture stays.
    const { captures } = await get(`/api/captures?participantId=${kim.id}`)
    expect(captures).toMatchObject([{ id: started.captureId, participantName: 'Kim' }])

    // Enabled, they start over with a new link.
    expect(
      (await app.request(`/api/participants/${kim.id}/enable`, json({}, { cookie }))).status,
    ).toBe(200)
    expect((await access(kim.id)).access).toBe('not_invited')
    expect((await app.request('/api/ext/link', json({ code: kimCode }))).status).toBe(404)
    const fresh = await invite_(kim.id)
    expect((await app.request('/api/ext/link', json({ code: fresh.code }))).status).toBe(200)
    expect((await (await ask()).json()).created).toBe(1)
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
    const unprocessed = (await get('/api/captures?status=unprocessed')).captures.length
    expect(unprocessed).toBeGreaterThan(0)
    expect(hello.data.captures.unprocessed).toBe(unprocessed)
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

    // An admin's name for the capture survives the AI's processing title.
    const rename = (name: unknown) =>
      app.request(`/api/captures/${captureId}`, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json', cookie },
        body: JSON.stringify({ name }),
      })
    let renamed = await rename('  Bug:   save   reloads the list ')
    expect(renamed.status).toBe(200)
    expect((await renamed.json()).capture.name).toBe('Bug: save reloads the list')

    const done = await call('complete_processing', {
      captureId,
      model: 'Test Model',
      title: 'Create invoice',
      summary: 'Test.',
    })
    expect(done.data.processed).toContain('by Test Model, run by Test Admin')
    expect((await get(`/api/captures/${captureId}`)).capture).toMatchObject({
      name: 'Bug: save reloads the list',
      title: 'Create invoice',
    })
    const listed = (await get(`/api/flows/${flowId}`)).captures
    expect(listed.find((c: { id: string }) => c.id === captureId)).toMatchObject({
      name: 'Bug: save reloads the list',
    })
    // Empty clears it; a missing name is refused.
    renamed = await rename('   ')
    expect((await renamed.json()).capture.name).toBeNull()
    expect((await rename(undefined)).status).toBe(400)
    const flowsAfter = await get(`/api/flows?projectId=${projectId}`)
    expect(flowsAfter.flows.find((f: { id: string }) => f.id === flowId)).toMatchObject({
      processedCount: 1,
    })
  })

  it('never takes audio: only the transcript text of what participants said', async () => {
    const auth = ext()
    const start = await app.request(
      '/api/ext/captures',
      json({ flowId, startUrl: 'https://legacy.test/' }, auth),
    )
    const captureId = (await start.json()).captureId as string
    // ModCap transcribes on the participant's computer and sends the words.
    const said = await app.request(
      `/api/ext/captures/${captureId}/events`,
      json(
        {
          fromSeq: 0,
          events: [
            { t: 900, tEnd: 2400, type: 'transcript', text: 'This is where I find invoices.' },
          ],
        },
        auth,
      ),
    )
    expect(said.status).toBe(200)
    // Recordings of a voice are refused, as events and as uploads.
    const clip = await app.request(
      `/api/ext/captures/${captureId}/events`,
      json(
        { fromSeq: 1, events: [{ t: 900, type: 'audio', blobId: 'x', durationMs: 1500 }] },
        auth,
      ),
    )
    expect(clip.status).toBe(400)
    const upload = await app.request(
      `/api/ext/captures/${captureId}/audio`,
      json({ t: 0, durationMs: 1000, wav: 'UklGRg==' }, auth),
    )
    expect(upload.status).toBe(404)
    expect((await app.request('/api/ext/transcribe', json({ wav: 'UklGRg==' }, auth))).status).toBe(
      404,
    )
    await app.request(`/api/ext/captures/${captureId}/stop`, json({}, auth))

    // Voice stored by older servers is deleted at startup: the file, its row and its event.
    const { db, schema } = await import('../src/db/index.ts')
    const { config } = await import('../src/config.ts')
    const { deleteVoiceRecordings } = await import('../src/domain.ts')
    const { eq } = await import('drizzle-orm')
    const rel = path.join(captureId, 'blb_old.wav')
    const abs = path.join(config.dataDir, 'blobs', rel)
    fs.mkdirSync(path.dirname(abs), { recursive: true })
    fs.writeFileSync(abs, 'RIFF')
    db.insert(schema.blobs)
      .values({ id: 'blb_old', captureId, mime: 'audio/wav', bytes: 4, path: rel })
      .run()
    db.insert(schema.captureEvents)
      .values({ captureId, seq: 99, t: 900, type: 'audio', payload: { type: 'audio', t: 900 } })
      .run()
    expect(deleteVoiceRecordings()).toBe(1)
    expect(fs.existsSync(abs)).toBe(false)
    expect(db.select().from(schema.blobs).where(eq(schema.blobs.id, 'blb_old')).all()).toEqual([])
    const left = db
      .select()
      .from(schema.captureEvents)
      .where(eq(schema.captureEvents.captureId, captureId))
      .all()
    expect(left.map((e) => e.type)).toEqual(['transcript'])
    expect(deleteVoiceRecordings()).toBe(0)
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
