# Architecture

ModFactory is one Node.js app plus one browser extension, in one repo.

```
            business user's Chrome                          developer's AI
        ┌───────────────────────────┐            ┌──────────────────────────────┐
        │  ModCap (MV3 extension)   │            │ Claude Code / Codex / Copilot│
        │  clicks · inputs · nav    │            │  does the analysis with its  │
        │  network · screenshots    │            │  own model and tokens        │
        │  voice (mic) · narration  │            └──────────────┬───────────────┘
        └─────────────┬─────────────┘                           │ MCP (Streamable HTTP)
                      │ REST /api/ext/*  (bearer: link token)   │ /mcp  (bearer: personal token)
                      ▼                                         ▼
        ┌────────────────────────────────────────────────────────────────────────┐
        │                         ModFactory server (Hono)                       │
        │  /api/ext   ingest        /mcp   tools + instructions   /connect  pairing│
        │  /api       console API   /api/stream  SSE live updates                 │
        │                     SQLite (Drizzle) + blob files                       │
        └───────────────────────────────────┬────────────────────────────────────┘
                                            │ serves
                                            ▼
                               Admin console (React SPA)
```

## Pieces

| Path | Package | What it is |
| --- | --- | --- |
| `apps/server` | `@modfactory/server` | Hono on Node. REST for ModCap and the console, MCP server at `/mcp`, `/connect` pairing page, SSE stream. Serves the built console. SQLite via Drizzle, files in `~/.modfactory`. |
| `apps/console` | `@modfactory/console` | Admin web app: projects, participants, flows, findings, Connect your AI. React + Vite + Tailwind + TanStack Query. |
| `apps/modcap` | `@modfactory/modcap` | **ModCap**, the Chrome extension. WXT, MV3. |
| `packages/shared` | `@modfactory/shared` | Zod schemas and constants every app shares: capture events, finding kinds, the page↔extension protocol. Source-only TS, bundled by each app. |
| `packages/modspec` | `@modfactory/modspec` | **ModSpec**, reserved name for future spec tooling. |

## Key flows

### Pairing (one-click setup)
1. Admin adds a participant; the server issues a 6-digit code.
2. Admin sends `https://<server>/connect?code=482913`.
3. The page embeds `<meta name="modfactory-config" content='{"v":1,"serverUrl":...}'>`.
4. ModCap's content script spots the tag and answers `modfactory:hello`. The page shows *Extension detected*, or *Not installed or disabled* after about a second.
5. On **Connect**, ModCap opens its own confirmation window that shows the server address. Only after the user confirms does it call `POST /api/ext/link {code}`, which returns a long-lived extension token (stored hashed on the server).

The confirmation step is what stops a hostile page from planting a fake tag and pointing ModCap at its own server.

### Capture
`POST /api/ext/flows` → `POST /api/ext/flows/:id/events` (batches of up to 500, idempotent per `seq`) → `POST /api/ext/flows/:id/stop`. Screenshots arrive as data URLs and are stored as blob files. Every write publishes a live event to the console over SSE.

### AI processing (the hub and spoke)
ModFactory has no model and stores no AI keys. A developer creates a personal MCP token in the console and adds `/mcp` to their AI client.

1. `list_flows`: the AI sees unprocessed flows.
2. `start_processing`: claims the flow (30-minute lease so two AIs don't collide) and returns **the processing instructions**, the transcript and the first page of events.
3. The AI reads more with `get_flow_events` and writes results with typed tools: `add_step`, `add_use_case`, `add_business_rule`, `add_pain_point`, `add_improvement`, `flag_slow_api`, `save_artifact`. Each tool validates its input with the Zod schema in `packages/shared/src/findings.ts`, so results have the same shape whatever model wrote them.
4. `complete_processing`: marks the flow processed with the model name, the developer (from the token) and the time.

The processing instructions live in `apps/server/src/mcp/instructions.ts`. That file is the product's "prompt", so treat changes to it like code changes.

## Decisions

- **One repo.** The onboarding story is `git clone && npm install && npm start`, and the server, console, extension and MCP tools share one schema package. Splitting the repo would mean versioning that contract across repos for no gain yet.
- **npm workspaces** rather than pnpm, so the README's `npm install` just works.
- **Default port 6633**, which spells MODF on a phone keypad. IANA lists 6633 for OpenFlow, which is very unlikely on a developer laptop. Override with `MODFACTORY_PORT`.
- **Stateless MCP.** A fresh server per request, attributed to the token's user, so the server scales horizontally with no sticky sessions.
- **REST for ingest, MCP for AI.** The design doc says ModCap uploads "through its MCP interface". It uses plain REST instead, because MCP is built for model tool calls, not bulk streaming uploads. Both paths go through the same `domain.ts`.
- **Narration is transcribed on the server, locally.** ModCap records the mic in an offscreen document (a service worker can't), cuts the audio into clips at pauses, and uploads each clip to `/api/ext/flows/:id/audio`. The server stores it and runs Whisper (transformers.js + ONNX Runtime, CPU) on it, then returns the segments. ModCap puts `audio` and `transcript` events on the timeline itself, so sequence numbers stay its own. No audio leaves the server and there are no API keys. The browser's speech API was ruled out because it sends audio to Google and can't choose a microphone. Mic permission is granted once on ModCap's `mic.html` page, because Chrome only shows the prompt on a visible page.
- **SQLite first.** Zero setup on localhost. A Postgres option for shared deployments is an open item.

## Open items

- Postgres support for shared servers.
- Roles beyond owner (invite admins and members).
- Redaction rules per project (beyond password and credit-card fields).
- Publishing ModCap to the Chrome Web Store, then setting `MODFACTORY_MODCAP_INSTALL_URL`.
- Hosting the `legacy95.modfactory.dev` sample app.
