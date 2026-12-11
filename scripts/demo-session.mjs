#!/usr/bin/env node
import { realpathSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

/**
 * Records a demo capture on a ModFactory server, the way ModCap would: a club admin moves a
 * player to another team in a legacy app, waits on slow calls, exports to Excel to find the
 * player, and loses their place when Save reloads the page. Use it to try processing and
 * diagrams without recording a real session. It's filed under the flow "Move a player to
 * another team" (made if the project doesn't have it), or the flow named with --flow.
 *
 *   node scripts/demo-session.mjs --link "http://localhost:6633/connect?code=mfinv_…" [--flow "Move a player"]
 *
 * The link is a participant's connect link from the console (Participants → Invite → Copy link
 * only). It works once and takes over that participant's ModCap access, so add a participant
 * just for demos and invite them again for each run.
 * Also imported by the server tests, so the demo and the tests use the same capture.
 */

const players = [
  {
    id: 4471,
    name: 'Jordan Avery',
    email: 'jordan.avery@example.com',
    team: 'Under 12s Red',
    position: 'Goalkeeper',
  },
  {
    id: 4472,
    name: 'Priya Natarajan',
    email: 'priya.n@example.com',
    team: 'Under 12s Red',
    position: 'Defender',
  },
  {
    id: 4473,
    name: 'Sam Okafor',
    email: 'sam.okafor@example.com',
    team: 'Under 12s Red',
    position: 'Forward',
  },
]
const json = (v) => JSON.stringify(v)
const base = 'https://legacy.example.test'
const api = (path) => `${base}${path}`

/** What the participant did, in order. Narration comes later, as ModCap's does. */
export const DEMO_ACTIONS = [
  { t: 0, type: 'navigation', url: `${base}/today`, title: 'Today', kind: 'load' },
  {
    t: 320,
    type: 'network',
    method: 'GET',
    requestUrl: api('/api/v1/today'),
    status: 200,
    durationMs: 210,
    initiator: 'fetch',
    responseBody: json({ fixtures: 2, unpaidFees: 3 }),
  },
  { t: 4000, type: 'click', selector: 'nav a[href="/players"]', text: 'Players' },
  { t: 4100, type: 'navigation', url: `${base}/players`, title: 'Players', kind: 'pushState' },
  {
    t: 4200,
    type: 'network',
    method: 'GET',
    requestUrl: api('/api/v1/playersByTeam?teamId=12'),
    status: 200,
    durationMs: 774,
    initiator: 'xhr',
    responseBody: json({ team: 'Under 12s Red', players }),
  },
  { t: 7500, type: 'input', selector: '#search', label: 'Search', value: 'Avery' },
  {
    t: 8000,
    type: 'network',
    method: 'GET',
    requestUrl: api('/api/v1/players/search?q=Avery'),
    status: 504,
    durationMs: 3012,
    initiator: 'xhr',
    responseBody: json({ error: 'Gateway timeout' }),
  },
  { t: 12000, type: 'click', selector: 'button.export', text: 'Export CSV' },
  {
    t: 12100,
    type: 'network',
    method: 'GET',
    requestUrl: api('/api/v1/players/export.csv'),
    status: 200,
    durationMs: 2300,
    initiator: 'fetch',
  },
  { t: 15000, type: 'marker', label: 'Participant switched to Excel' },
  { t: 26000, type: 'click', selector: 'tr[data-id="4471"] a', text: 'Jordan Avery' },
  {
    t: 26100,
    type: 'navigation',
    url: `${base}/legacy/player/edit.jsp?playerId=4471`,
    title: 'Edit player',
    kind: 'load',
  },
  {
    t: 26300,
    type: 'network',
    method: 'GET',
    requestUrl: api('/api/v1/players/4471'),
    status: 200,
    durationMs: 312,
    initiator: 'xhr',
    responseBody: json(players[0]),
  },
  { t: 29000, type: 'click', selector: 'select#team', text: 'Team' },
  { t: 30000, type: 'input', selector: 'select#team', label: 'Team', value: 'Under 12s Blue' },
  { t: 31000, type: 'input', selector: '#shirt', label: 'Shirt number', value: '17' },
  { t: 33800, type: 'click', selector: 'button[type=submit]', text: 'Save' },
  {
    t: 33850,
    type: 'network',
    method: 'POST',
    requestUrl: api('/api/v1/players/4471'),
    status: 200,
    durationMs: 312,
    initiator: 'xhr',
    requestBody: json({ team: 'Under 12s Blue', shirt: 17 }),
    responseBody: json({ ok: true }),
  },
  { t: 34300, type: 'navigation', url: `${base}/players`, title: 'Players', kind: 'load' },
  {
    t: 34400,
    type: 'network',
    method: 'GET',
    requestUrl: api('/rest-api/users/profile'),
    status: 200,
    durationMs: 164,
    initiator: 'fetch',
  },
  {
    t: 34500,
    type: 'network',
    method: 'GET',
    requestUrl: api('/api/v1/playersAndTeams'),
    status: 200,
    durationMs: 1444,
    initiator: 'xhr',
    responseBody: json({ teams: ['Under 12s Red', 'Under 12s Blue'], players }),
  },
  {
    t: 35950,
    type: 'network',
    method: 'GET',
    requestUrl: api('/api/v1/playersByTeam?teamId=12'),
    status: 200,
    durationMs: 793,
    initiator: 'xhr',
    responseBody: json({ team: 'Under 12s Red', players: players.slice(1) }),
  },
  { t: 37000, type: 'click', selector: 'button.bulk', text: 'Bulk edit' },
  {
    t: 37200,
    type: 'navigation',
    url: `${base}/players/bulk`,
    title: 'Bulk edit',
    kind: 'pushState',
  },
]

/** What they said, transcribed after the fact. */
export const DEMO_TRANSCRIPT = [
  {
    t: 1200,
    tEnd: 4200,
    text: "I start every morning on the Today screen. It's actually pretty handy.",
  },
  { t: 5200, tEnd: 7300, text: 'Loading the team list always takes a while.' },
  { t: 11000, tEnd: 13600, text: 'Search never works, it just spins and then errors.' },
  {
    t: 13800,
    tEnd: 18500,
    text: 'So I export everything to Excel, find the player there, and come back to look them up by hand.',
  },
  { t: 31500, tEnd: 33500, text: 'Changing the team right on the edit screen is nice.' },
  {
    t: 36000,
    tEnd: 39500,
    text: 'And every time I save, the whole page reloads and I lose my place. The bulk edit grid is great though, I wish everything worked like that.',
  },
].map((e) => ({ ...e, type: 'transcript', confidence: 0.92 }))

export const DEMO_EVENTS = [...DEMO_ACTIONS, ...DEMO_TRANSCRIPT]

async function main() {
  const arg = (name) => {
    const i = process.argv.indexOf(`--${name}`)
    return i > 0 ? process.argv[i + 1] : undefined
  }
  const link = arg('link') ? new URL(arg('link')) : undefined
  const server = (link?.origin ?? arg('server') ?? 'http://localhost:6633').replace(/\/$/, '')
  const code = link?.searchParams.get('code') ?? arg('code')
  if (!code) {
    console.error(
      'Usage: node scripts/demo-session.mjs --link <connect link from the console> [--flow NAME]',
    )
    process.exit(1)
  }
  const post = async (path, body, token) => {
    const res = await fetch(`${server}${path}`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        ...(token ? { authorization: `Bearer ${token}` } : {}),
      },
      body: JSON.stringify(body),
    })
    const data = await res.json().catch(() => ({}))
    if (!res.ok) throw new Error(`${path}: ${res.status} ${data.error ?? JSON.stringify(data)}`)
    return data
  }
  const { token, participant, project } = await post('/api/ext/link', {
    code,
    modcapVersion: 'demo',
  })
  // Backdate the start so the capture's duration matches its timeline (about 40 s).
  const startedAt = new Date(Date.now() - 40_000).toISOString()
  const { captureId, flow } = await post(
    '/api/ext/captures',
    {
      flowName: arg('flow') ?? 'Move a player to another team',
      startUrl: `${base}/today`,
      startedAt,
    },
    token,
  )
  await post(`/api/ext/captures/${captureId}/events`, { fromSeq: 0, events: DEMO_EVENTS }, token)
  await post(`/api/ext/captures/${captureId}/stop`, { totalEvents: DEMO_EVENTS.length }, token)
  console.log(
    `Recorded demo capture ${captureId} of "${flow.name}" (${DEMO_EVENTS.length} events) for ${participant.name} in ${project.name}.\nOpen ${server}/captures/${captureId}, then ask your AI: "process capture ${captureId}".`,
  )
}

const invoked = process.argv[1] && realpathSync(process.argv[1])
if (invoked === realpathSync(fileURLToPath(import.meta.url))) await main()
