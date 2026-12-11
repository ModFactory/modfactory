import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { beforeAll, describe, expect, it } from 'vitest'
// @ts-expect-error plain JS script, shared with `node scripts/demo-session.mjs`
import { DEMO_EVENTS } from '../../../scripts/demo-session.mjs'

process.env.MODFACTORY_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'modfactory-test-'))
process.env.MODFACTORY_LOG = '0'
process.env.MODFACTORY_TRANSCRIBE = '0'

const { runMigrations, db, schema } = await import('../src/db/index.ts')
const { createApp } = await import('../src/http/app.ts')
const domain = await import('../src/domain.ts')
const { analyzeMermaid } = await import('../src/lib/mermaid.ts')
runMigrations()
const app = createApp()

const here = path.dirname(fileURLToPath(import.meta.url))
const instructionsFile = path.resolve(here, '../instructions/diagrams.md')

const post = (body: unknown, headers: Record<string, string> = {}) => ({
  method: 'POST',
  headers: { 'content-type': 'application/json', ...headers },
  body: JSON.stringify(body),
})

let cookie = ''
let token = ''
let captureId = ''

async function call(name: string, args: Record<string, unknown>) {
  const res = await app.request(
    '/mcp',
    post(
      { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } },
      { authorization: `Bearer ${token}`, accept: 'application/json, text/event-stream' },
    ),
  )
  const body = await res.json()
  const text: string = body.result.content[0].text
  return body.result.isError
    ? { isError: true as const, text }
    : { isError: false as const, data: JSON.parse(text) }
}

const save = (args: Record<string, unknown>) =>
  call('save_diagram', { captureId, model: 'Test Model', title: 'Test', ...args })

/** Elements linking every node/task/message to event #0, so a test can focus on one rule. */
async function linkAll(mermaid: string) {
  const model = await analyzeMermaid(mermaid)
  if (!model.ok) throw new Error(model.error)
  const legend = new Set(
    (model.subgraphs ?? []).filter((s) => /legend/i.test(s.id)).flatMap((s) => s.nodes),
  )
  const refs = [
    ...(model.nodes ?? []).filter((n) => !legend.has(n.id)).map((n) => n.id),
    ...(model.tasks ?? []).map((t) => t.task.trim()),
    ...(model.messages ?? []).map((m) => m.text.trim()),
  ]
  return refs.map((ref) => ({ ref, eventRefs: [0] }))
}

const JOURNEY = `journey
  title Move a player to another team
  section Players
    Open the Players list: 3: Club admin
    Search fails (3 s): 1: Club admin
  section Edit player
    Change the team: 4: Club admin`

beforeAll(async () => {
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
    post({ username: 'admin', password: 'password123' }),
  )
  cookie = login.headers.get('set-cookie')?.split(';')[0] ?? ''
  token = (await (await app.request('/api/tokens', post({ name: 'test' }, { cookie }))).json())
    .token

  const actor = { userId: 'usr_test', displayName: 'Test Admin' }
  const project = domain.createProject({ name: 'Club admin' }, actor)
  const participant = domain.createParticipant(project.id, { name: 'Alex', role: 'Club admin' })
  captureId = domain.startCapture(participant, { flowName: 'Move a player' }).captureId
  domain.appendEvents(captureId, 0, DEMO_EVENTS)
  domain.stopCapture(captureId)
})

describe('diagrams over MCP', () => {
  it('hands out the editable instructions with processing and with start_diagrams', async () => {
    const md = fs.readFileSync(instructionsFile, 'utf8')
    const started = await call('start_processing', { captureId })
    expect(started.isError).toBe(false)
    if (started.isError) return
    expect(started.data.instructions).toContain('**Diagrams** (save_diagram)')
    expect(started.data.diagramInstructions).toBe(md)

    const diagrams = await call('start_diagrams', { captureId, diagramTypes: ['api_sequence'] })
    if (diagrams.isError) throw new Error(diagrams.text)
    expect(diagrams.data.instructions).toBe(md)
    expect(diagrams.data.make).toEqual([{ diagramType: 'api_sequence', label: 'API sequence' }])
    expect(diagrams.data.transcript).toHaveLength(6)
    expect(diagrams.data.existingVersions).toEqual([])
  })

  it('saves a diagram, and saving again makes a new version', async () => {
    const elements = [
      { ref: 'Open the Players list', eventRefs: [2, 3, 4] },
      { ref: 'Search fails (3 s)', eventRefs: [5, 6, 26] },
      { ref: 'Change the team', eventRefs: [14, 28] },
    ]
    const v1 = await save({ diagramType: 'user_journey', mermaid: JOURNEY, elements })
    if (v1.isError) throw new Error(v1.text)
    expect(v1.data).toMatchObject({ diagramType: 'user_journey', version: 1 })
    expect(v1.data.view).toContain(`/captures/${captureId}#diagrams`)

    // Fenced source is accepted and stored bare.
    const v2 = await save({
      diagramType: 'user_journey',
      mermaid: `\`\`\`mermaid\n${JOURNEY}\n\`\`\``,
      elements,
    })
    if (v2.isError) throw new Error(v2.text)
    expect(v2.data.version).toBe(2)

    const capture = await (
      await app.request(`/api/captures/${captureId}`, { headers: { cookie } })
    ).json()
    const saved = capture.findings.filter((f: { kind: string }) => f.kind === 'diagram')
    expect(saved).toHaveLength(2)
    expect(saved[1].data).toMatchObject({
      diagramType: 'user_journey',
      version: 2,
      mermaid: JOURNEY,
    })
    expect(saved[1].eventRefs).toEqual([2, 3, 4, 5, 6, 14, 26, 28])
    expect(saved[1].createdByModel).toBe('Test Model')

    const again = await call('start_diagrams', { captureId })
    if (again.isError) throw new Error(again.text)
    expect(again.data.existingVersions.map((v: { version: number }) => v.version)).toEqual([1, 2])
  })

  it('rejects broken Mermaid with the parser error, so the AI can fix it', async () => {
    const res = await save({
      diagramType: 'friction_flowchart',
      mermaid: 'flowchart TD\n  N1["Players list] --> N2',
      elements: [{ ref: 'N1', eventRefs: [3] }],
    })
    expect(res.isError).toBe(true)
    expect(res.isError && res.text).toContain('The diagram was not saved')
    expect(res.isError && res.text).toContain("Mermaid can't parse it")
    expect(res.isError && res.text).toContain('Parse error on line')
  })

  it('rejects the wrong kind of diagram for the type', async () => {
    const res = await save({
      diagramType: 'api_sequence',
      mermaid: JOURNEY,
      elements: [{ ref: 'x', eventRefs: [0] }],
    })
    expect(res.isError && res.text).toContain('must be a Mermaid `sequenceDiagram` diagram')
  })

  it('requires every element to link to real events, and lists all problems at once', async () => {
    const res = await save({
      diagramType: 'friction_flowchart',
      mermaid: 'flowchart TD\n  N1["Players list"] --> N2["Edit player"] --> N3["Save"]',
      elements: [
        { ref: 'N1', eventRefs: [3] },
        { ref: 'N9', eventRefs: [11] },
        { ref: 'N3', eventRefs: [999] },
      ],
    })
    expect(res.isError).toBe(true)
    if (!res.isError) return
    expect(res.text).toContain('these 3 problems')
    expect(res.text).toContain('Missing: Node N2 ("Edit player")')
    expect(res.text).toContain('elements has "N9", which is not a node id')
    expect(res.text).toContain('#999, which is not an event in this capture')
  })

  it('makes repeated sequence messages unique, so each links to its own events', async () => {
    const mermaid = `sequenceDiagram
  App->>API: GET /api/v1/playersByTeam
  App->>API: GET /api/v1/playersByTeam`
    const res = await save({
      diagramType: 'api_sequence',
      mermaid,
      elements: [{ ref: 'GET /api/v1/playersByTeam', eventRefs: [4, 21] }],
    })
    expect(res.isError && res.text).toContain('Two messages read "GET /api/v1/playersByTeam"')
  })

  it('rejects real user data: captured values, ids in paths, emails, query values', async () => {
    const mermaid = `sequenceDiagram
  actor U as Club admin
  U->>App: Open Jordan Avery
  App->>API: GET /api/v1/players/4471
  App->>API: GET /api/v1/players/search?q=Avery
  API-->>App: 200 for jordan.avery@example.com
  App->>API: POST /api/v1/players/:id (Under 12s Blue)`
    const res = await save({
      diagramType: 'api_sequence',
      mermaid,
      elements: await linkAll(mermaid),
    })
    expect(res.isError).toBe(true)
    if (!res.isError) return
    expect(res.text).toContain('Line 4 contains a record id in a URL path ("/4471")')
    expect(res.text).toContain('a query string with real values ("?q=Avery")')
    expect(res.text).toContain('an email address')
    expect(res.text).toContain('Line 3 contains "Jordan Avery", a real value from this capture')
    expect(res.text).toContain('"Under 12s Blue", a real value from this capture')
  })

  it('allows field names, endpoints, status codes and timings', async () => {
    const mermaid = `sequenceDiagram
  actor U as Club admin
  U->>App: Edit player (team, shirt)
  App->>API: POST /api/v1/players/:id
  API-->>App: 200 · 312 ms
  App->>API: GET /api/v1/playersAndTeams
  API-->>App: 200 · 1444 ms (slow)
  App->>API: GET /api/v1/players/search
  API-->>App: 504 Gateway timeout · 3012 ms`
    const res = await save({
      diagramType: 'api_sequence',
      mermaid,
      elements: await linkAll(mermaid),
    })
    if (res.isError) throw new Error(res.text)
    expect(res.data.version).toBe(1)
  })

  it('keeps diagrams readable in light and dark themes', async () => {
    const flowchart = `%%{init: {'theme': 'dark'}}%%
flowchart TD
  N1["Players list"]:::pain --> N2["Edit"]
  style N2 fill:#ff0000
  classDef pain fill:#fde2e2,stroke:#d33a3a`
    const res = await save({
      diagramType: 'friction_flowchart',
      mermaid: flowchart,
      elements: await linkAll(flowchart),
    })
    expect(res.isError).toBe(true)
    if (!res.isError) return
    expect(res.text).toContain('Remove the theme settings (theme)')
    expect(res.text).toContain('classDef pain sets fill but not color')
    expect(res.text).toContain('style N2 sets fill but not color')

    const sequence = `sequenceDiagram
  rect rgb(255, 230, 200)
    App->>API: GET /api/v1/playersAndTeams
  end`
    const rect = await save({
      diagramType: 'api_sequence',
      mermaid: sequence,
      elements: await linkAll(sequence),
    })
    expect(rect.isError && rect.text).toContain('rect rgb(255, 230, 200) is opaque')
  })

  it('the examples in the instructions pass every check', async () => {
    const md = fs.readFileSync(instructionsFile, 'utf8')
    const examples = [...md.matchAll(/```mermaid\n([\s\S]*?)```/g)].map((m) => m[1]?.trim() ?? '')
    expect(examples).toHaveLength(3)
    const types = ['user_journey', 'friction_flowchart', 'api_sequence']
    for (const [i, mermaid] of examples.entries()) {
      const res = await save({ diagramType: types[i], mermaid, elements: await linkAll(mermaid) })
      if (res.isError) throw new Error(`Example ${types[i]}:\n${res.text}`)
    }
  })
})
