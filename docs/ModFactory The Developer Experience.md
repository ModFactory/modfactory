# ModFactory: The Developer Experience

Dec 4, 2026 · @Matt Nicolls

## The problem, and how ModFactory solves it

You've been handed a legacy app to modernize. The code is a mess: half of it is dead, the business rules are buried, and the people who really know how it works are in accounting, not engineering. So discovery turns into weeks of meetings, whiteboards and notes that still miss the edge cases. Then your AI churns through the whole codebase, dead code and all, with no idea how anyone actually uses the thing.

ModFactory captures how the app is really used, straight from the people who use it. A business user walks through their work and talks out loud. ModFactory records every screen, click, API call and payload, lined up with what they said. That capture becomes structured, queryable context for the AI you already use, through a built-in MCP server. You never hand over an API key. Your own Claude, GPT or Copilot does the analysis, and the results flow back into one shared dashboard.

You can go from `git clone` to an analyzed capture in about seven minutes. Here's how.

## Step 1: Clone and start it

```bash
git clone https://github.com/modfactory/modfactory.git
cd modfactory
npm install
npm start
```

ModFactory is a Node.js app. It opens in your browser at `localhost` and uses SQLite by default, so there's no database to set up. The ModFactory MCP server starts with it and is on by default.

## Step 2: Make yourself the admin

ModFactory sees there's no admin yet and that you're on localhost, so it assumes you're the owner. You pick a username and password, and you're the super admin.

You don't enter an AI API key. That's on purpose, and it comes up again in Step 8.

## Step 3: Create your first project

A project is one app you're modernizing. You give it a name, such as "Customer Maintenance", and the URL of the legacy app. For this walkthrough, use the sample app:

`https://legacy95.modfactory.dev`

Legacy95 is a deliberately bad, Windows-95-style app we host so you can try a capture before you point ModFactory at your own system.

## Step 4: Add a participant

A participant is the person whose work you're capturing. In real use that's a business user, such as "Susan, Accounts Payable". For this first run, add yourself.

You enter a name, a role and, if you like, an email address. ModFactory creates the participant and an invite with a one-time connect link. The participant doesn't need an account or a password. They only need the link.

## Step 5: Install the browser extension

The admin console has an "Install browser extension" button, so the app is where you get the extension. It runs in Chrome and saves nothing anywhere until it's linked to your ModFactory server.

With a real participant, you send them the invite from the console (copy it, or open it in your email app), or walk them through it on a Teams or Zoom call.

## Step 6: Link the extension

The participant opens their connect link in Chrome. The page finds the extension and asks it to connect; the extension shows its own confirmation, naming the server and the participant, and links on one click. The link works once and expires after 7 days. If it's lost, or the participant moves to a new computer, invite them again: that makes a new link and disconnects the old one.

Someone who can't open the link in Chrome can paste it into the extension's popup instead.

The console detects the link and shows the participant as connected. Every capture from this browser is now tied to that person and that project.

Open question: which default port ModFactory ships with.

## Step 7: Capture a flow

A **flow** is a business task, such as *Create invoice*. A **capture** is one person's recording of it, so the same flow can be captured by several people.

Go to `https://legacy95.modfactory.dev`, click the extension, name the task you're about to do (*Create invoice*) and click **Start recording**. The browser asks for microphone access; allow it. Then do the task, and talk while you work:

> "OK, to make an invoice I have to dig through three folders in this tree view... I always forget which one... and I can't drag the line items, so I retype them."

While you work, the extension records:

- What you say, transcribed to text with timestamps
- Every click, field entry and page change
- Screenshots at each step
- Every backend call the browser makes, with its request, response and timing

It lines all of that up on one timeline, so each complaint is tied to the screen, the click and the API call it's about. Click **Stop recording** when you're done. The extension sends the capture to the ModFactory server.

## Step 8: Watch it appear in the console

Keep the admin console open in another tab. The capture shows up in real time, under its flow: the participant, the project, a step-by-step timeline of screenshots, the transcript, and each API call, which you can expand to see what was sent and what came back.

The capture is marked **Unprocessed**. Nothing has been analyzed yet, because ModFactory has no AI of its own. That's the next step, and it's done by your AI.

## Step 9: Connect your AI to the ModFactory MCP server

The console has a **Connect your AI** page with setup instructions for each client: Claude (Claude Code, Claude Desktop), ChatGPT and Codex, and GitHub Copilot. Each one comes down to adding the ModFactory MCP server's address to your AI client's MCP settings.

The connection runs from your AI in to ModFactory. ModFactory never stores your key or calls your model, so there's nothing new for IT or a budget owner to approve.

## Step 10: Ask for your flows

In your AI client, type:

> show flows

Your AI calls the MCP server and lists the flows in the project, with how many captures each has and how many are unprocessed. *Create invoice* has your one capture, unprocessed.

## Step 11: Process the capture

Pick the flow. The exchange goes like this:

> **You:** Tell me about the invoice flow.
>
> **AI:** It has one capture, and it hasn't been processed yet. Would you like me to process it now?
>
> **You:** Yes.

Your AI then asks the MCP server what processing means. The server sends back the raw capture and ModFactory's instructions for analyzing it: what to pull out (steps, use cases, business rules, pain points, improvement ideas, slow API calls) and which tools to save each piece with.

Your AI does the analysis with your model and your tokens. It writes each result back through specific MCP tools, such as *add use case* and *add pain point*. The server checks every call against that tool's input schema, assigns the IDs and links the pieces together, so every processed capture has the same structure no matter which model did the work.

When it's done, the capture is marked **Processed**, with a record of who did it, for example:

> Processed 2026-12-04 14:12 by Claude Opus 5.5, run by Chris Mellor

The console updates at the same time: the capture now shows its use cases, pain points and suggestions next to the timeline.

## Step 12: Ask more people, explore the flow and build from it

One person's way of doing a task is a start. To hear from more, open the flow in the console, pick participants and click **Ask to capture**, with a note if you like. Each one's extension shows a red number on its icon and a window with your request, and their capture lands under the same flow. Ask your AI to *process the invoice flow* and it works through each new capture in turn.

Once the flow is processed, the rest of the MCP tools open up, and you just talk to your AI about it:

- "What business rules did you find in the invoice flow?"
- "Which API endpoints does this flow call, and which were slow?"
- "What did the participant complain about most?"
- "Write a spec for a modern version of this flow."
- "Build a UI proof of concept that fixes these pain points, using the same backend endpoints."

The last two are where it pays off. Your AI already has the real API calls, payloads, rules and complaints, so it can generate a working front end on the existing endpoints, or the code for a new one, with your usual tools. Specs, mockups and other results can be saved back through the MCP server, so they show up in the console for the rest of the team.

ModFactory deliberately stops at context and analysis. Writing and shipping the new app stays with Claude Code, Codex, Copilot or whatever your team already uses.

## Why it works

ModFactory is a hub, and your developers' AIs are the spokes. The server stores captures and hands out instructions. All the thinking happens in the AI tools your team already has.

&#91;embedded content: ModFactory hub and spoke · captures in, AI processing out\]

- **No API keys, ever.** Your AI connects in to ModFactory, so IT never has to approve pasting a key into a new tool.
- **The work is shared.** Any developer's AI can process any unprocessed capture, and the console shows which are done and which are waiting.
- **The results are consistent.** Structured MCP tool calls give every processed capture the same shape, whether Claude, GPT or Copilot did the work.
- **Every result is traceable.** Each one records the model, the developer and the time.
- **It scales up without a rebuild.** The same app you ran on localhost can be deployed on a shared server for the whole team.

## Supplemental: One-click extension setup

Instead of typing settings into the extension, the participant opens a link. A connect link such as `/connect?code=mfinv_…` takes a participant from install to connected in one click.

**How it works**

1. **The console serves a connect page.** The page carries the setup values in its HTML, such as a `<meta name="modfactory-config">` tag with the server address, the project, the participant and the link's one-time code.
2. **The extension notices the page.** Its content script finds the ModFactory tag and answers the page: "installed, version X."
3. **The page shows the status.** If the answer comes back within about a second, the page shows *Extension detected*. If not, it shows *Not installed or disabled*, with an install link.
4. **The extension asks before saving.** It shows a prompt such as "Connect to ModFactory at localhost as Susan (Accounts Payable)?" One click on **Connect** stores the server address and links the participant.

**Design notes**

- **Disabled looks the same as not installed.** A disabled extension can't run, so the page can only say "not installed or disabled" and point to `chrome://extensions`.
- **Always ask the user to confirm.** Any website could add a fake ModFactory tag and point the extension at a hostile server. A one-click confirmation, or a short-lived pairing token in the link, closes that hole.
- **Use a content script rather than Chrome's page-to-extension messaging.** Chrome's built-in route (`externally_connectable`) only works for domains named in the extension when it's built. That covers `localhost` and modfactory.dev, but not a company's self-hosted domain. A content script works on any domain, and the extension already needs broad site access to capture legacy apps.
