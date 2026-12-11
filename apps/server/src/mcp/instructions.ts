import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

/**
 * ModFactory has no AI of its own. These texts are how it delegates the thinking
 * to the developer's AI: the server hands out the raw capture plus these
 * instructions, and the AI writes structured results back through MCP tools.
 */

export const SERVER_INSTRUCTIONS = `ModFactory records business users doing real work in legacy web apps: their clicks, inputs, page changes, network calls with payloads, screenshots, and a transcript of what they said out loud, all on one timeline.

- A flow is a named business task, e.g. "Add Customer" (flw_ ids).
- A capture is one participant's recording of a flow (cap_ ids). A flow can have several, e.g. three people each adding a customer their own way.
- A capture request is an admin asking a participant to capture a flow.

ModFactory has no AI of its own. You are the analyst, and you process one capture at a time. When a user asks about a capture that is not processed yet, offer to process it. To process: call start_processing, follow the instructions it returns, write each result with the add_* tools, then call complete_processing. Asked to process a flow, process each of its unprocessed captures in turn.

To make or remake a capture's diagrams on request (user journey, friction flowchart, API sequence), call start_diagrams.

Useful starting points: hello (check the connection and see what's waiting), list_flows ("show flows"), get_flow, list_captures, get_capture, list_findings. Every finding you write is attributed to you (the model) and to the developer whose token you use, so pass your exact model name in the model field.`

export const PROCESSING_INSTRUCTIONS = `# Processing a ModFactory capture

You are analyzing a capture: a recording of a real business user doing their job in a legacy app, while talking out loud. Your output becomes the shared, structured knowledge the team uses to modernize this app. Work from evidence in the capture. Do not invent behaviour you cannot see.

The capture belongs to a flow, the business task it shows (capture.flow, e.g. "Add Customer"). If the participant was asked to capture it, capture.request.note says what the admin wanted to see. Other participants may capture the same flow; each capture is processed on its own, so describe what this participant did.

## Read the capture
- The transcript (type "transcript") is the participant's own words. It is the best source for intent, pain and unwritten rules. Participants are asked to say what they're doing and why, what they like, what's hard to use, and ideas for improvements: turn likes into requirements to keep, and ideas into improvements.
- Transcripts are added after speech is transcribed, so their seq numbers come later than the clicks they describe. Line events up by t (ms since the capture started), not by seq. "audio" events are the recordings behind the transcript; you can ignore them.
- clicks, inputs and navigation show what they actually did. network events show the backend calls behind each screen, with request/response bodies and timing.
- Each event has a seq number. Use get_capture_events with afterSeq to page through everything; filter with types when you only need some.
- Cite evidence: put the seq numbers of the events behind each finding in eventRefs. This is what links findings to the timeline in the console.

## Write these, in this order
1. **Steps** (add_step): the ordered things the user did, at the level a business analyst would write them. Usually 5 to 30.
2. **Use cases** (add_use_case): the goals being accomplished, with actor, main flow and alternates. Usually 1 to 3 per capture.
3. **Business rules** (add_business_rule): validations, calculations, approvals, required fields, sequencing. Mark each as observed, stated or inferred, with your confidence.
4. **Pain points** (add_pain_point): where the user struggled, complained, hesitated, retyped, or waited. Quote the transcript.
5. **Improvements** (add_improvement): concrete ideas that fix pain points. Reference the pain point finding ids they address.
6. **Slow API calls** (flag_slow_api): network calls that took over 1000 ms, or that the user visibly waited on.
7. **Diagrams** (save_diagram): a user journey, a friction flowchart and an API sequence diagram. Follow diagramInstructions in this response. If save_diagram reports problems, fix them and save again.

Then call **complete_processing** with a short title for what this capture shows, a 2 to 4 sentence summary, and your model name.

## Quality bar
- One finding per idea. Short, specific titles.
- Prefer the participant's vocabulary for screens and fields.
- If something is ambiguous, say so in body and set confidence to low, rather than guessing.
- Passwords and masked fields are redacted on purpose. Never try to reconstruct them.`

export const PROCESS_CAPTURE_PROMPT = (captureId: string) =>
  `Process ModFactory capture ${captureId}. Call start_processing with captureId "${captureId}", follow the instructions it returns exactly, write every finding with the add_* tools, and finish with complete_processing. Then give me a short summary of what you found.`

export const GENERATE_DIAGRAMS_PROMPT = (captureId: string) =>
  `Make the diagrams for ModFactory capture ${captureId}. Call start_diagrams with captureId "${captureId}", follow the instructions it returns, and save each diagram with save_diagram. If save_diagram reports problems, fix them and save again. Then tell me what each diagram shows.`

/**
 * Instructions that live in Markdown files next to the server (apps/server/instructions/),
 * so they can be edited without touching code. Read on every call: an edit applies to the
 * next request, no rebuild or restart.
 */
function instructionsDir(): string {
  const here = path.dirname(fileURLToPath(import.meta.url))
  // ../../instructions from src/mcp (dev), ../instructions from dist (build).
  for (const candidate of [
    path.resolve(here, '../../instructions'),
    path.resolve(here, '../instructions'),
  ]) {
    if (fs.existsSync(path.join(candidate, 'diagrams.md'))) return candidate
  }
  throw new Error('Could not find the instructions folder (apps/server/instructions).')
}

/** How to draw a capture's three diagrams. Source: apps/server/instructions/diagrams.md */
export const diagramInstructions = () =>
  fs.readFileSync(path.join(instructionsDir(), 'diagrams.md'), 'utf8')
