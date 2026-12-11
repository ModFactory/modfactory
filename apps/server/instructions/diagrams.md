# Diagrams for a ModFactory capture

Make three Mermaid diagrams of this capture and save each one with `save_diagram`:

1. **User journey** (`user_journey`): the steps the participant took, scored by how they felt.
2. **Friction flowchart** (`friction_flowchart`): the path the participant took through the task, with pain points, slow steps, things they like and workarounds marked.
3. **API sequence** (`api_sequence`): what the participant did and the backend calls each action triggered, with slow calls flagged.

People paste these into GitHub, Jira, Confluence and Notion, in light and dark mode. Each one must make sense on its own to someone who never saw the recording.

## Rules for all three

**Draw only what the capture shows.** Use the transcript for how they felt and why, and clicks, inputs, navigation and network events for what happened. If you've already written findings (steps, pain points, slow APIs), build on them so the diagrams and findings agree.

**Link every element to its events.** In `elements`, give one entry per element with the seq numbers of the events it came from:

- Flowchart: one entry per node. `ref` is the node id. Use short ids: `N1`, `N2`...
- Journey: one entry per task. `ref` is the task text, exactly as written.
- Sequence: one entry per message (arrows both ways). `ref` is the message text, exactly as written.

Every task and message text must be unique within its diagram. When the same call happens twice, tell them apart with the timing or the screen, e.g. `GET /api/teams (774 ms)` and `GET /api/teams (793 ms)`.

**No real user data.** Show screen names, field names, endpoints, HTTP methods, status codes and timings. Never names, emails, phone numbers, addresses, record ids, typed values, record contents, tokens, or quotes from the transcript. Template ids in paths (`/players/:id`) and leave query values out. Write timings with units (`1444 ms`, `1.4 s`).

**Let the theme come from wherever it's pasted.**

- No `%%{init}%%` theme settings and no frontmatter `config` theme.
- Color flowchart nodes only with the palette classes below. Each one sets fill, stroke and text color together, so labels stay readable on light and dark pages.
- In sequence diagrams, highlight with translucent `rect rgba(...)` blocks only, never an opaque color.

**Keep them readable.** Aim for 8 to 25 nodes, tasks or messages. Merge repetitive events (ten keystrokes in one field are one step). Use the participant's words for screens and fields. Keep labels short.

**Mermaid syntax that breaks easily:**

- Flowchart labels: wrap them in double quotes, `N1["Open Players (list)"]`, and don't put double quotes inside.
- Sequence messages: no `;` or `#`. Those characters end the line or start an escape.
- Journey tasks: the line is `Task text: score: Actor`, so don't use `:` inside the task text.

## 1. User journey

```mermaid
journey
  title Edit a player's team
  section Today screen
    Open the Today dashboard: 4: Club admin
  section Players
    Open the Players list: 3: Club admin
    Wait for the team list (1.4 s): 1: Club admin
    Bulk-edit grid: 5: Club admin
```

- Use one `section` per screen or phase.
- The actor is the participant's role (from the capture's participant), never their name.
- Score how they felt, based on what they said and did:
  - **5:** they said they liked it, or it was clearly effortless.
  - **4:** smooth.
  - **3:** neutral.
  - **2:** friction (hesitation, retyping, searching, a small complaint).
  - **1:** blocked or frustrated (errors, long waits, giving up, strong complaints).

## 2. Friction flowchart

```mermaid
flowchart TD
  N1["Today dashboard"] --> N2["Players list"]
  N2 --> N3["Wait for team list · 1.4 s"]:::slow
  N3 --> N4{"Player in this team?"}
  N4 -->|no| N5["Export to Excel to search"]:::workaround
  N5 -.->|back to the app| N6["Edit player"]
  N4 -->|yes| N6
  N6 --> N7["Save · full page reload"]:::pain
  N2 --> N8["Bulk-edit grid"]:::like

  classDef pain fill:#fde2e2,stroke:#d33a3a,color:#5c1111
  classDef slow fill:#fdf0d5,stroke:#c98a10,color:#5a3b00
  classDef like fill:#dcf5e3,stroke:#2f9e57,color:#0f3d20
  classDef workaround fill:#e8e2ff,stroke:#6a4ce0,color:#2a1a6e,stroke-dasharray:5 3
```

- `flowchart TD` (or `LR` for long, linear captures). Nodes are steps, screens and decisions. Edges are the order they happened in.
- Copy the four `classDef` lines exactly. Use only the classes that apply:
  - `pain`: they struggled, complained, hit an error, or retyped.
  - `slow`: they waited. Put the timing in the label.
  - `like`: they said they like it. Keep this when modernizing.
  - `workaround`: they left the app or bent it to get the job done (Excel, email, paper, another tool, a second tab). Use a dotted edge `-.->` to go out and come back.
- Optionally add a legend in `subgraph Legend`, one node per class you used. Legend nodes need no `elements`.

## 3. API sequence

```mermaid
sequenceDiagram
  actor U as Club admin
  participant App as Web app
  participant API as /api/v1
  U->>App: Open Players
  App->>API: GET /api/v1/playersByTeam
  API-->>App: 200 · 774 ms
  U->>App: Save player
  App->>API: POST /api/v1/players/:id
  API-->>App: 200 · 312 ms
  App->>App: Full page reload
  rect rgba(245, 158, 11, 0.15)
    App->>API: GET /api/v1/playersAndTeams
    API-->>App: 200 · 1444 ms (slow)
    Note over App,API: The participant waited on this call
  end
```

- The actor is the participant's role. Participants are the app's UI and the backends, named by host or path prefix.
- Show each user action, then the calls it triggered and their responses (status and duration).
- Skip noise: static assets, analytics, polling, and calls nothing depends on.
- Flag slow calls (over 1000 ms, or calls the participant visibly waited on): wrap them in `rect rgba(245, 158, 11, 0.15)` and write `(slow)` in the response. Show errors (4xx, 5xx) with `rect rgba(220, 38, 38, 0.15)`.
- Notes don't need `elements` entries.

## Saving

Call `save_diagram` once per diagram, with:

- `diagramType`.
- A short `title`.
- The Mermaid source in `mermaid`, without fences.
- `elements`.
- Your model name in `model`.
- Optionally, a `body` of one or two sentences on what the diagram shows.

`save_diagram` checks the diagram before saving it: Mermaid syntax, that every element is linked to real events, that it has no captured data, and the theme rules. If it returns problems, fix every one and call it again with the whole corrected diagram. Don't stop until all three are saved.

Every save is a new version, and earlier versions stay in the console. When asked to remake one diagram, save only that one.
