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
| `apps/server` | `@modfactory/server` | Hono on Node. REST for ModCap and the console, MCP server at `/mcp`, `/connect` pairing page, SSE stream. Serves the built console. SQLite via Drizzle, files in `~/.modfactory` (or the install's `.env` says where). `npm start` runs `scripts/launch.mjs` first: it checks the port and data folder, asks when another install or program is in the way, and saves the answers to `.env`. |
| `apps/console` | `@modfactory/console` | Admin web app: projects, participants, flows, captures, capture requests, findings, Connect your AI. React + Vite + Tailwind + TanStack Query. |
| `apps/modcap` | `@modfactory/modcap` | **ModCap**, the Chrome extension. WXT, MV3. |
| `packages/shared` | `@modfactory/shared` | Zod schemas and constants every app shares: capture events, finding kinds, the page↔extension protocol. Source-only TS, bundled by each app. |
| `packages/modspec` | `@modfactory/modspec` | **ModSpec**, reserved name for future spec tooling. |

## Key flows

### Terms
- **Flow**: a named business task in a project, such as *Add Customer* (`flw_`). An admin creates it in the console, or a participant names it in ModCap when they start recording. Names are unique per project, ignoring case. Flows carry free-form tags (`PATCH /api/flows/:id {tags}`, stored as a JSON list on the flow): one of each ignoring case, and a tag the project already uses keeps the project's spelling. The console's flow list filters by them; a flow must have every tag picked.
- **Capture**: one participant's recording of one flow (`cap_`). A flow collects many captures: *Add Customer* captured by three people is one flow with three captures. Events, screenshots, narration and findings belong to a capture. An admin can name a capture (`PATCH /api/captures/:id {name}`, empty clears it) to mark a variation of the flow, such as an exception case or a bug demo. The name is separate from `title`, the one-line description the AI writes when it processes the capture, so processing never replaces it. Unnamed captures go by participant and date.
- **Capture request**: an admin asking a participant to capture a flow (`req_`), with an optional note. Status: `pending` → `in_progress` (ModCap started a capture for it) → `captured`, or `declined` (by the participant) or `cancelled` (by the admin). A participant has at most one open request per flow.

ModCap 0.2 called a capture a "flow". Migration `0002` turned each of those into a flow with one capture, keeping the old id for the flow and giving the capture the same suffix with `cap_`.

### Pairing (one-click setup)
1. Admin adds a participant and clicks **Invite**. The server makes a one-time secret (`mfinv_…`, stored only as a hash) that expires in 7 days, and returns `https://<server>/connect?code=<secret>` with an invite message. Inviting sends nothing by itself: the console shows the message as a draft the admin can edit. If `MODFACTORY_SMTP_URL` is set, they can send it from there (`POST /api/participants/:id/invite/email` with the link's code; the server checks it is the current unused link and that the message still contains it, sends it with nodemailer as plain text, and records where it went). Any SMTP service works: the server never calls an email API. Otherwise, or if sending fails, they copy the message or open it in their own mail app. The SMTP address holds a password: it is never logged or returned, and mail server errors are scrubbed of it.
2. Admin sends the link to the participant.
3. The page embeds `<meta name="modfactory-config" content='{"v":1,"serverUrl":...}'>`.
4. ModCap's content script spots the tag and answers `modfactory:hello`. The page shows *Extension detected*, or *Not installed or disabled* after about a second.
5. On **Connect**, ModCap opens its own confirmation window that shows the server address. Only after the user confirms does it call `POST /api/ext/link {code}`, which returns a long-lived extension token (stored hashed on the server).

The confirmation step is what stops a hostile page from planting a fake tag and pointing ModCap at its own server.

ModCap 0.4 keeps a link per project (`links` in `chrome.storage.local`, keyed by server address plus participant id), on one server or several. A new invite adds a project; inviting the same project again replaces its link. It polls each one for requests, and the popup's **Save to** picks where the next recording goes. Older ModCaps hold one link, and a new one replaces it.

Opening the page doesn't use the link up, so email scanners that open links can't spend it. Only `POST /api/ext/link` does, after the participant clicks Connect. A used link answers 409 ("already used"), an expired one 410.

A participant's **access** is derived from these fields: `not_invited`, `invited`, `invite_expired`, `connected` or `disabled`. Inviting again replaces the link and clears the extension token at once, which is how access is reset (a lost laptop, a new computer).

Participants are disabled, never deleted, so their captures and findings stay. Disabling clears the extension token (ModCap gets a 401), makes their link refuse (403) and cancels their open capture requests. A disabled participant can't be invited or asked to capture. Enabling puts them back at `not_invited`: they need a new link.

### Capture
`POST /api/ext/captures {requestId | flowId | flowName}` → `POST /api/ext/captures/:id/events` (batches of up to 500, idempotent per `seq`) → `POST /api/ext/captures/:id/stop`. Screenshots arrive as data URLs and are stored as blob files. Every write publishes a live event to the console over SSE.

Starting with `flowName` finds the flow by name or creates it. Starting with `flowId` answers the participant's oldest pending request for that flow, if there is one. Stopping marks the capture's request `captured`.

ModCap 0.2's routes still work: `POST /api/ext/flows` starts a capture under a new flow named after the page, and `/api/ext/flows/:id/{events,stop}` accept its ids. ModCap 0.3 falls back to them when a server has no `/api/ext/captures`.

### Captures saved on the participant's computer
ModCap can also record with no server: **Save to → This computer**, or **Record without ModFactory** before linking anything. Events go into the extension's IndexedDB (`lib/localStore.ts`) instead of the server, screenshots as PNG files, and what was said as `transcript` events, as for a server. When the participant stops, ModCap opens its Save page, which asks for a folder with the File System Access API (no extension permission) and writes a new subfolder: `index.html` (the static viewer, `lib/viewer.html`), `capture.json` (`format: "modcap.capture"`, every event), `capture.js` (the same data, because a page opened from disk can't fetch JSON) and `screenshots/`. Then ModCap deletes its copy. There are no findings or diagrams: those come from the developer's AI, through a server. Recordings not yet saved are listed in the popup.

### Capture requests
The admin picks participants on a flow's page and sends a request (`POST /api/flows/:id/requests`). ModCap polls `GET /api/ext/requests` once a minute with `chrome.alarms`, shows the number of open requests as a red badge on its toolbar icon (REC while recording), and opens its own request window once for each new request. The participant starts the capture from there or from the popup, or declines it (`POST /api/ext/requests/:id/decline`).

### AI processing (the hub and spoke)
ModFactory has no model and stores no AI keys. A developer creates a personal MCP token in the console and adds `/mcp` to their AI client.

1. `list_flows` and `list_captures`: the AI sees the flows and their unprocessed captures. It processes one capture at a time.
2. `start_processing`: claims the capture (30-minute lease so two AIs don't collide) and returns **the processing instructions**, the transcript and the first page of events.
3. The AI reads more with `get_capture_events` and writes results with typed tools: `add_step`, `add_use_case`, `add_business_rule`, `add_pain_point`, `add_improvement`, `flag_slow_api`, `save_artifact`. Each tool validates its input with the Zod schema in `packages/shared/src/findings.ts`, so results have the same shape whatever model wrote them.
4. `save_diagram`, three times: a user journey, a friction flowchart and an API sequence diagram, in Mermaid (see Diagrams below).
5. `complete_processing`: marks the capture processed with the model name, the developer (from the token) and the time.

The processing instructions live in `apps/server/src/mcp/instructions.ts`. That file is the product's "prompt", so treat changes to it like code changes.

### Diagrams
Each processed capture gets three Mermaid diagrams, for people to paste into GitHub, Jira, Confluence or Notion: a **user journey** (steps scored 1 to 5 by how the participant felt), a **friction flowchart** (pain, slow, like and workaround nodes) and an **API sequence** (user actions and the calls they trigger, slow calls flagged).

- **The AI draws them.** The instructions are in `apps/server/instructions/diagrams.md`, read fresh on every call, so an edit applies to the next request with no rebuild or restart. `start_processing` includes them; `start_diagrams` hands them out on their own, for making or remaking diagrams on request.
- **The server checks them before saving** (`apps/server/src/diagrams.ts`). The diagram must parse with Mermaid's own parser. That parser needs a DOM, so it runs in a worker thread with jsdom (`src/lib/mermaid-worker.ts`), away from the main thread's globals. Every flowchart node, journey task and sequence message must link to events that exist in the capture. No values captured in the session may appear (typed values, values from request and response bodies, query strings), and neither may emails, UUIDs or ids in URL paths. Theme settings are not allowed, palette fills must set a text color, and highlights must be translucent, so the diagram reads on light and dark pages. Any problems go back to the AI as one numbered list, and nothing is saved until it passes.
- **Versions.** Diagrams are findings of kind `diagram`. Each save is a new version (1, 2, 3...) per capture and type. Nothing regenerates on its own, and old versions stay.
- **Console.** The capture page renders them with the same Mermaid version, previews them in light or dark, copies the source as Mermaid or as a Markdown block, and downloads SVG or PNG. Click an element to see its events, then jump to them in the timeline.

## Decisions

- **One repo.** The onboarding story is `git clone && npm install && npm start`, and the server, console, extension and MCP tools share one schema package. Splitting the repo would mean versioning that contract across repos for no gain yet.
- **npm workspaces** rather than pnpm, so the README's `npm install` just works.
- **Default port 6633**, which spells MODF on a phone keypad. IANA lists 6633 for OpenFlow, which is very unlikely on a developer laptop. Override with `MODFACTORY_PORT`.
- **Stateless MCP.** A fresh server per request, attributed to the token's user, so the server scales horizontally with no sticky sessions.
- **REST for ingest, MCP for AI.** The design doc says ModCap uploads "through its MCP interface". It uses plain REST instead, because MCP is built for model tool calls, not bulk streaming uploads. Both paths go through the same `domain.ts`.
- **Narration is transcribed in ModCap, and only the words leave the participant's computer.** ModCap listens in an offscreen document (a service worker can't), cuts the audio into clips at pauses, and transcribes each clip there, in a worker (`lib/transcribe.worker.ts`), with Whisper base.en on ONNX Runtime's CPU build (transformers.js). Model and runtime ship inside ModCap (`scripts/fetch-model.mjs` puts the model, about 77 MB and not in git, into `public/models/` before `dev`, `build` and `zip`), so nothing is downloaded and there are no API keys. The offscreen document sends the background `transcript` lines and drops the audio; at Stop it finishes the last clips (up to a minute) before closing. ModFactory never receives or stores audio: the capture event schema has no audio event, and servers that stored voice clips before delete them at startup. The browser's speech API was ruled out because it sends audio to Google and can't choose a microphone. Mic permission is granted once on ModCap's `mic.html` page, because Chrome only shows the prompt on a visible page.
- **SQLite first.** Zero setup on localhost. A Postgres option for shared deployments is an open item.

## Open items

- Postgres support for shared servers.
- Roles beyond owner (invite admins and members).
- Redaction rules per project (beyond password and credit-card fields).
- Hosting the `legacy95.modfactory.dev` sample app.
