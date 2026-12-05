<div align="center">

# ◆ ModFactory

**Capture how a legacy app is really used, and hand it to your AI as structured context.**

[modfactory.dev](https://modfactory.dev) · [Developer experience](docs/ModFactory%20The%20Developer%20Experience.md) · [Architecture](docs/architecture.md)

</div>

---

A business user walks through their work and talks out loud. **ModCap**, the browser extension, records every screen, click, API call and payload, lined up with what they said. ModFactory stores it and exposes it over **MCP**, so the AI you already use (Claude, Codex, Copilot) does the analysis with your model and your tokens, and writes structured results back for the whole team.

No API keys, ever. ModFactory has no AI of its own: your AI connects in.

## Quick start

```bash
git clone https://github.com/modfactory/modfactory.git
cd modfactory
npm install
npm start
```

This opens <http://localhost:6633>, where a setup wizard walks you through it: create your admin account, **connect your AI first** (one command, then ask it to _say hello to ModFactory_ and watch it go green), name your first project, add yourself as a participant, install **ModCap** (the server hands you the extension and checks it's installed), connect it with one click, record your first flow, then go back to your AI and have it process the flow while the page updates live.

Requires Node 22+ (`.nvmrc` pins 24).

## What's in the box

|                                        |                                                                                                                   |
| -------------------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| [`apps/server`](apps/server)           | The ModFactory server: REST API, MCP server at `/mcp`, `/connect` pairing page, live updates. SQLite, zero setup. |
| [`apps/console`](apps/console)         | The admin console: projects, participants, flows, findings, _Connect your AI_.                                    |
| [`apps/modcap`](apps/modcap)           | **ModCap**, the Chrome extension that does the capturing.                                                         |
| [`packages/shared`](packages/shared)   | Schemas and protocol shared by everything above.                                                                  |
| [`packages/modspec`](packages/modspec) | **ModSpec**, reserved for future spec tooling.                                                                    |

## Connect your AI

In the console, open **Connect your AI**, create a token, and paste the snippet for your client. For Claude Code:

```bash
claude mcp add --transport http modfactory http://localhost:6633/mcp \
  --header "Authorization: Bearer mfmcp_..."
```

Then just ask: _"show flows"_, then _"process the latest one"_.

## Development

```bash
npm run dev          # server :6633 (watch) + console :5173 (Vite) + ModCap (WXT, opens Chrome)
npm run dev:app      # server + console only
npm run build:modcap # build the extension → apps/modcap/.output/chrome-mv3 (load unpacked)
npm test             # vitest
npm run lint         # biome
npm run typecheck
```

Data lives in `~/.modfactory` (set `MODFACTORY_DATA_DIR` to change it). Settings are in [.env.example](.env.example).

Database changes: edit `apps/server/src/db/schema.ts`, then `npm run db:generate -w @modfactory/server`. Migrations run on startup.

## Naming

**ModFactory** is the product, **ModCap** is the extension, **ModSpec** is the spec tooling. Everything machine-facing is lowercase with no hyphen: `modfactory` (GitHub org, repo, CLI, data dir), the `@modfactory/*` npm scope, `MODFACTORY_*` env vars, and `modfactory.dev`.
