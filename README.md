<div align="center">

# ◆ ModFactory

**Capture how a legacy app is really used, and hand it to your AI as structured context.**

[modfactory.dev](https://modfactory.dev) · [Developer experience](docs/ModFactory%20The%20Developer%20Experience.md) · [Architecture](docs/architecture.md)

</div>

---

A business user does their real work in a legacy web app and talks out loud while they do it. **ModCap**, a Chrome extension, records every screen, click, API call and payload, lined up with what they said. ModFactory stores it and serves it over **MCP**, so the AI you already use (Claude Code, Codex, Copilot) does the analysis with your model and your tokens, and writes structured results back for the whole team.

No API keys, ever. ModFactory has no AI of its own: your AI connects in. ModCap writes out what people say on their own computer and sends only the words: no voice is ever sent or stored.

## Get started

### 1. You need

- **Node.js 24** (22 or newer works). [nvm](https://github.com/nvm-sh/nvm) makes this easy: the steps below use it.
- **Google Chrome**, or another Chromium browser (Edge, Brave, Arc)
- **An AI coding assistant**: Claude Code, Claude Desktop, Codex or VS Code with Copilot
- About **1 GB** of disk for dependencies and the local speech model
- macOS or Linux. Windows should work but isn't tested yet.

### 2. Get the code and start it

```bash
git clone git@github.com:ModFactory/modfactory.git
cd modfactory
nvm install
npm install
npm start
```

`nvm install` reads `.nvmrc`, installs Node 24 if needed and switches this terminal to it. Without nvm, check `node -v` shows v22 or newer.

`npm start` builds everything and starts the server. When you see this, it's ready:

```
  ◆ ModFactory v0.1.0

  Console   http://localhost:6633
  MCP       http://localhost:6633/mcp
  Data      ~/.modfactory/modfactory.db
```

Your browser opens <http://localhost:6633>. If it doesn't, open it yourself.

`npm start` asks before it starts only if there's a choice to make:

- **Port 6633 is taken by another program**: use the next free port, or quit so you can free it.
- **Another ModFactory is already running there**: open that one, or start this install separately, on its own port with its own data.
- **`~/.modfactory` already holds another install's data**: keep separate data for this install, or share it.

It saves your answers to `.env` in the repo folder, so it doesn't ask again. To run a second copy of ModFactory for testing, clone it into another folder and run `npm start` there: choose **separately** and it gets its own port, data and setup.

> During `npm install`, npm may list install scripts it skipped for `onnxruntime-node` and `protobufjs`. That's on purpose: they only fetch optional GPU files.

### 3. Follow the setup wizard

The wizard takes about five minutes and walks you through everything, one step at a time:

| Step               | What happens                                                                                                                                                                                                             |
| ------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **1. Admin**       | Create your admin account. Only possible from the machine running the server.                                                                                                                                            |
| **2. Your AI**     | Pick your AI and paste one command. For Claude Code it adds ModFactory, starts Claude and says hello: your developer card turns green live.                                                                              |
| **3. Project**     | Name the app you're modernizing and give its URL.                                                                                                                                                                        |
| **4. Participant** | Add yourself as the first person to record. Later, add the business users who do this work every day.                                                                                                                    |
| **5. Install**     | Add **ModCap** from the [Chrome Web Store](https://chromewebstore.google.com/detail/modcap/olcepjgfoocjaeilbonmdcllamiepfpe). The wizard notices. (No store access? It also offers this server's copy to load unpacked.) |
| **6. Verify**      | Checks the ModCap version. Pin it: puzzle piece in the toolbar, then the pin next to ModCap.                                                                                                                             |
| **7. Connect**     | One click links ModCap to this server. ModCap asks you to confirm in its own window.                                                                                                                                     |
| **8. Microphone**  | Allow the mic (choose **Allow while visiting the site**, not "Allow this time"), pick your microphone and test it.                                                                                                       |
| **9. Record**      | Record your first capture (see below).                                                                                                                                                                                   |
| **10. Process**    | Go back to your AI and ask it to _"Process my latest ModFactory capture"_. Watch the findings arrive live.                                                                                                               |

### 4. Record a capture

A **flow** is a business task, such as _Add Customer_. A **capture** is one person's recording of it, so a flow can have many captures from different people.

1. Open the app you want to show, and go to where your task starts.
2. Click the **ModCap** icon in Chrome's toolbar, choose the flow (or name a new one), then **Start recording**.
3. Do the task the way you normally would, and **talk out loud** the whole time:
   - what you're doing at each step, and why
   - what you like about the system
   - what is slow, confusing or hard to use
   - ideas that would make it better
4. Click **Stop recording** on the red bar at the bottom of the page, or in the ModCap popup.

The red bar shows **🎙 Hearing you** while your voice is coming through. If it says your voice isn't being recorded, click **Fix**.

To ask other people to capture a flow, pick the project in the console, create the flow under **Flows**, and click **Ask to capture** with the participants picked. Their ModCap shows a red number on its toolbar icon and opens a window with your request. You see each request's status on the flow's page.

### 5. Put your AI to work

In your AI, try:

- _"Process my latest ModFactory capture"_: steps, use cases, business rules, pain points and improvement ideas, each linked to the moments in the recording
- _"What were the biggest pain points?"_
- _"Which API calls were slow?"_
- _"Write a spec for a modern version of this screen"_

Results show up on the capture's page in the console, credited to you and your model. Ask _"Process the Add Customer flow"_ to have it process each of a flow's unprocessed captures in turn.

## Everyday use

| To…                          | Do this                                                                                                                                                                                                                                                                                                                                |
| ---------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Start ModFactory             | `npm start` in the repo folder                                                                                                                                                                                                                                                                                                         |
| Stop it                      | `Ctrl+C` in that terminal                                                                                                                                                                                                                                                                                                              |
| Update to the latest version | `git pull`, `npm install`, `npm start`. Then update ModCap (below).                                                                                                                                                                                                                                                                    |
| Update ModCap                | Chrome updates it from the Chrome Web Store on its own. To update now: `chrome://extensions` → **Developer mode** → **Update**. A copy loaded unpacked: download `http://localhost:6633/downloads/modcap.zip`, unzip it **over the folder you loaded before**, then click reload on ModCap. Removing and re-adding it would unlink it. |
| Reconnect your AI            | Console → your name at the bottom of the sidebar → **Connect your AI**, or **Help → Setup guide**                                                                                                                                                                                                                                      |
| Start over                   | Console → **Settings → Data → Reset ModFactory**. Then remove ModCap from Chrome.                                                                                                                                                                                                                                                      |

Your data lives in `~/.modfactory`: the database and screenshots. An install you started separately keeps its data in `.modfactory` inside its own folder, so deleting that folder deletes its data.

## Troubleshooting

**"MCP server modfactory already exists"**: run `claude mcp remove modfactory`, then paste the setup command again. The command the wizard gives you now does this for you. An install on another port is named after its port (`modfactory-6634`), so two installs don't replace each other's entry in your AI.

**ModCap isn't detected by the wizard**: make sure it's turned on in `chrome://extensions`, then reload the wizard page.

**My voice wasn't recorded**: open the ModCap popup and click **Change** next to the microphone. Allow the mic and choose the option that keeps it allowed. On a Mac, also check **System Settings → Privacy & Security → Microphone → Google Chrome**. Each recording's timeline has a _Voice:_ note that says what happened.

**`Segmentation fault` or `EBADENGINE` warnings**: the terminal is on an older Node. Run `nvm install`, then `rm -rf node_modules && npm install && npm start`.

**Port 6633 is taken**: `npm start` offers the next free port and remembers it in `.env`. To pick one yourself, set `MODFACTORY_PORT` in `.env`. Avoid 6665 to 6669 and 6697: Chrome refuses to connect to them.

**ModCap records into the wrong ModFactory**: ModCap connects to one ModFactory at a time. Open the console of the one you want, go to **Participants**, click **Invite again** for that participant and open the new link.

## Configuration

Everything is optional. Put them in `.env` in the repo folder (see [.env.example](.env.example)), or set them as environment variables, which win over `.env`. `npm start` writes `MODFACTORY_PORT` and `MODFACTORY_DATA_DIR` there when you answer its questions.

| Variable                        | Default                      | What it does                                                                                                                                |
| ------------------------------- | ---------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| `MODFACTORY_PORT`               | `6633`                       | Port to listen on                                                                                                                           |
| `MODFACTORY_HOST`               | `127.0.0.1`                  | Use `0.0.0.0` to let other machines reach a shared server                                                                                   |
| `MODFACTORY_PUBLIC_URL`         | `http://localhost:<port>`    | The address participants' browsers and AI clients use                                                                                       |
| `MODFACTORY_DATA_DIR`           | `~/.modfactory`              | Where data is stored. Relative paths start at the repo folder.                                                                              |
| `MODFACTORY_OPEN`               | `1`                          | `0` stops `npm start` from opening the browser                                                                                              |
| `MODFACTORY_SMTP_URL`           | none                         | Emails participants their invites, e.g. `smtps://user:password@smtp.example.com:465`. Unset, the console shows each invite for you to send. |
| `MODFACTORY_EMAIL_FROM`         | none                         | The sender of invite emails, e.g. `"ModFactory <modfactory@example.com>"`. Needed with SMTP.                                                |
| `MODFACTORY_MODCAP_INSTALL_URL` | the Chrome Web Store listing | Where the setup wizard and connect links send people to install ModCap. Set it empty to offer only this server's copy, loaded unpacked.     |

**Sending invites by email** works with any mail service that offers SMTP. With [Resend](https://resend.com), verify a sending domain there, create an API key, and set `MODFACTORY_SMTP_URL=smtps://resend:<API key>@smtp.resend.com:465` and a `MODFACTORY_EMAIL_FROM` on that domain. Restart ModFactory, then use **Settings → General → Send test email** to check it. If a password has characters such as `@`, `:` or `/`, percent-encode them (`@` is `%40`).

## What's in the box

|                                        |                                                                                                  |
| -------------------------------------- | ------------------------------------------------------------------------------------------------ |
| [`apps/server`](apps/server)           | The ModFactory server: REST API, MCP server at `/mcp`, live updates. SQLite, zero setup.         |
| [`apps/console`](apps/console)         | The admin console and setup wizard: projects, participants, flows, captures, findings, settings. |
| [`apps/modcap`](apps/modcap)           | **ModCap**, the Chrome extension that records.                                                   |
| [`packages/shared`](packages/shared)   | Schemas and protocol shared by everything above.                                                 |
| [`packages/modspec`](packages/modspec) | **ModSpec**, reserved for future spec tooling.                                                   |

## Development

| Command                | What it does                                                                                           |
| ---------------------- | ------------------------------------------------------------------------------------------------------ |
| `npm run dev`          | Server on :6633 or the port in `.env` (watch), console on :5173 (Vite), and ModCap (WXT, opens Chrome) |
| `npm run dev:app`      | Server and console only                                                                                |
| `npm run build:modcap` | Build the extension into `apps/modcap/dist/chrome-mv3` (load unpacked)                                 |
| `npm test`             | Tests (Vitest)                                                                                         |
| `npm run lint`         | Lint and format check (Biome)                                                                          |
| `npm run typecheck`    | TypeScript                                                                                             |

Database changes: edit `apps/server/src/db/schema.ts`, then `npm run db:generate -w @modfactory/server`. Migrations run on startup. See [CLAUDE.md](CLAUDE.md) for conventions and [docs/architecture.md](docs/architecture.md) for how it fits together.

## Naming

**ModFactory** is the product, **ModCap** is the extension, **ModSpec** is the spec tooling. Everything machine-facing is lowercase with no hyphen: `modfactory` (repo, CLI, data dir), the `@modfactory/*` npm scope, `MODFACTORY_*` env vars, and `modfactory.dev`.
