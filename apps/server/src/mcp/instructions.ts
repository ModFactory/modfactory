/**
 * ModFactory has no AI of its own. These texts are how it delegates the thinking
 * to the developer's AI: the server hands out the raw capture plus these
 * instructions, and the AI writes structured results back through MCP tools.
 */

export const SERVER_INSTRUCTIONS = `ModFactory stores recordings ("flows") of business users doing real work in legacy web apps: their clicks, inputs, page changes, network calls with payloads, screenshots, and a transcript of what they said out loud, all on one timeline.

ModFactory has no AI of its own. You are the analyst. When a user asks about a flow that is not processed yet, offer to process it. To process: call start_processing, follow the instructions it returns, write each result with the add_* tools, then call complete_processing.

Useful starting points: hello (check the connection and see what's waiting), list_flows ("show flows"), get_flow, list_findings. Every finding you write is attributed to you (the model) and to the developer whose token you use, so pass your exact model name in the model field.`

export const PROCESSING_INSTRUCTIONS = `# Processing a ModFactory flow

You are analyzing a recording of a real business user doing their job in a legacy app, while talking out loud. Your output becomes the shared, structured knowledge the team uses to modernize this app. Work from evidence in the capture. Do not invent behaviour you cannot see.

## Read the capture
- The transcript (type "transcript") is the participant's own words. It is the best source for intent, pain and unwritten rules. Participants are asked to say what they're doing and why, what they like, what's hard to use, and ideas for improvements: turn likes into requirements to keep, and ideas into improvements.
- Transcripts are added after speech is transcribed, so their seq numbers come later than the clicks they describe. Line events up by t (ms since the flow started), not by seq. "audio" events are the recordings behind the transcript; you can ignore them.
- clicks, inputs and navigation show what they actually did. network events show the backend calls behind each screen, with request/response bodies and timing.
- Each event has a seq number. Use get_flow_events with afterSeq to page through everything; filter with types when you only need some.
- Cite evidence: put the seq numbers of the events behind each finding in eventRefs. This is what links findings to the timeline in the console.

## Write these, in this order
1. **Steps** (add_step): the ordered things the user did, at the level a business analyst would write them. Usually 5 to 30.
2. **Use cases** (add_use_case): the goals being accomplished, with actor, main flow and alternates. Usually 1 to 3 per flow.
3. **Business rules** (add_business_rule): validations, calculations, approvals, required fields, sequencing. Mark each as observed, stated or inferred, with your confidence.
4. **Pain points** (add_pain_point): where the user struggled, complained, hesitated, retyped, or waited. Quote the transcript.
5. **Improvements** (add_improvement): concrete ideas that fix pain points. Reference the pain point finding ids they address.
6. **Slow API calls** (flag_slow_api): network calls that took over 1000 ms, or that the user visibly waited on.

Then call **complete_processing** with a short title, a 2 to 4 sentence summary, and your model name.

## Quality bar
- One finding per idea. Short, specific titles.
- Prefer the participant's vocabulary for screens and fields.
- If something is ambiguous, say so in body and set confidence to low, rather than guessing.
- Passwords and masked fields are redacted on purpose. Never try to reconstruct them.`

export const PROCESS_FLOW_PROMPT = (flowId: string) =>
  `Process ModFactory flow ${flowId}. Call start_processing with flowId "${flowId}", follow the instructions it returns exactly, write every finding with the add_* tools, and finish with complete_processing. Then give me a short summary of what you found.`
