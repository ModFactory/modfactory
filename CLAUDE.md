# ModFactory

Monorepo (npm workspaces). ModFactory = server + admin console + MCP; ModCap = Chrome extension; ModSpec = reserved. Product context: `docs/ModFactory The Developer Experience.md`. System design: `docs/architecture.md`.

## Layout

- `apps/server`: Hono on Node, SQLite via Drizzle. `src/domain.ts` holds business logic shared by REST (`src/http/*`) and MCP (`src/mcp/*`); put rules there, not in routes.
- `apps/console`: React 19 + Vite + Tailwind v4 + React Router + TanStack Query. Dev server on :5173 proxies to :6633.
- `apps/modcap`: WXT MV3 extension.
- `packages/shared`: Zod schemas + constants. Source-only TS (exports `src/index.ts`): never add a build step, the apps bundle it.

## Commands

- `npm run dev` / `npm run dev:app`, `npm start` (build + run), `npm test`, `npm run lint`, `npm run typecheck`
- Schema change: edit `apps/server/src/db/schema.ts`, then `npm run db:generate -w @modfactory/server`, then commit the new `drizzle/` files.

## Conventions

- Use Node 24 (`.nvmrc`). TypeScript strict, ESM, relative imports with `.ts` extensions.
- Biome formats: single quotes, no semicolons, 2 spaces, 100 cols.
- IDs are prefixed (`prj_`, `flw_`, `fnd_`… see `ID_PREFIX`). Secrets are `mf<kind>_…` and stored only as sha256 hashes.
- Contract changes (capture events, findings, page↔extension messages) start in `packages/shared`.
- `apps/server/src/mcp/instructions.ts` is the prompt that tells developers' AIs how to process flows. Changes there change product output: review them like code.
- `apps/server/instructions/*.md` are prompts too, kept in Markdown so they can be edited without code (read on every call). `diagrams.md` tells the AI how to draw a flow's diagrams. Its examples must pass the server's diagram checks, and `apps/server/test/diagrams.test.ts` checks that they do.
- Try processing without recording: add a participant, click Invite and copy the link, then `npm run demo -- --link "<link>"` records a demo session through the ModCap API. Links work once.
- ModFactory never calls an LLM or stores AI keys. Analysis always happens in the client's AI over MCP.
- Naming: "ModFactory", "ModCap", "ModSpec" in prose; `modfactory` / `@modfactory/*` / `MODFACTORY_*` in code.
