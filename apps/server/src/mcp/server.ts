import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js'
import {
  ArtifactData,
  BusinessRuleData,
  EventRefs,
  FindingKind,
  FlowStatus,
  ImprovementData,
  PainPointData,
  SlowApiData,
  StepData,
  UseCaseData,
} from '@modfactory/shared'
import { z } from 'zod'
import { config } from '../config.ts'
import * as domain from '../domain.ts'
import type { AuthedUser } from '../http/auth.ts'
import { VERSION } from '../version.ts'
import {
  PROCESS_FLOW_PROMPT,
  PROCESSING_INSTRUCTIONS,
  SERVER_INSTRUCTIONS,
} from './instructions.ts'

const json = (value: unknown): CallToolResult => ({
  content: [{ type: 'text', text: JSON.stringify(value, null, 2) }],
})

/** Turn domain errors into tool errors the model can read and recover from. */
const safe =
  <A>(fn: (args: A) => CallToolResult | Promise<CallToolResult>) =>
  async (args: A): Promise<CallToolResult> => {
    try {
      return await fn(args)
    } catch (err) {
      const message =
        err instanceof z.ZodError
          ? z.prettifyError(err)
          : err instanceof Error
            ? err.message
            : String(err)
      return { isError: true, content: [{ type: 'text', text: message }] }
    }
  }

const common = {
  flowId: z.string().describe('The flow this finding belongs to, e.g. flw_...'),
  title: z.string().min(1).max(200).describe('Short, specific title.'),
  body: z.string().optional().describe('Longer explanation in markdown, if useful.'),
  eventRefs: EventRefs,
  model: z.string().describe('Your exact model name, e.g. "Claude Opus 5.5".'),
}

/**
 * One McpServer per request (stateless Streamable HTTP). The authenticated
 * developer is closed over, so every write is attributed to them.
 */
export function createMcpServer(user: AuthedUser, clientName?: string) {
  const server = new McpServer(
    { name: 'modfactory', title: 'ModFactory', version: VERSION },
    { instructions: SERVER_INSTRUCTIONS },
  )

  const actor = (): domain.Actor => {
    const info = server.server.getClientVersion()
    return {
      userId: user.id,
      displayName: user.displayName ?? user.username,
      // Stateless: clientInfo is only on the initialize request; the route remembers it per token.
      client: info ? `${info.name} ${info.version}` : clientName?.slice(0, 200),
    }
  }

  /* ------------------------------ read ------------------------------ */

  server.registerTool(
    'hello',
    {
      title: 'Say hello to ModFactory',
      description:
        'Check the connection to ModFactory: who you are connected as, what is on the server, and what to do next. Use when the user asks to check, test, or say hello/hi to ModFactory.',
      annotations: { readOnlyHint: true },
    },
    safe(() => {
      const { projectCount, flowCounts } = domain.serverStats()
      const total = Object.values(flowCounts).reduce((a, b) => a + b, 0)
      const next =
        projectCount === 0
          ? 'The server is empty. In the browser, finish the ModFactory setup: create a project, install ModCap, and record a first flow. Then ask me to "show flows".'
          : total === 0
            ? 'No flows recorded yet. Record one with ModCap (click its toolbar icon, then Start flow), then ask me to "show flows".'
            : flowCounts.unprocessed > 0
              ? `${flowCounts.unprocessed} flow(s) are waiting to be processed. Ask me to "process the latest flow".`
              : 'Everything is processed. Ask me about the findings, e.g. "what were the biggest pain points?"'
      return json({
        hello: `Connected to ModFactory as ${user.displayName ?? user.username}.`,
        server: { url: config.publicUrl, version: VERSION },
        client: actor().client ?? null,
        projects: projectCount,
        flows: flowCounts,
        next,
      })
    }),
  )

  server.registerTool(
    'list_projects',
    {
      title: 'List projects',
      description: 'List ModFactory projects (each is one legacy app being modernized).',
      annotations: { readOnlyHint: true },
    },
    safe(() => json(domain.listProjects())),
  )

  server.registerTool(
    'list_flows',
    {
      title: 'List flows',
      description:
        'List captured flows, newest first. Use this for "show flows". Unprocessed flows are waiting for an AI to analyze them.',
      inputSchema: {
        projectId: z.string().optional(),
        status: FlowStatus.optional(),
        limit: z.number().int().max(200).optional(),
      },
      annotations: { readOnlyHint: true },
    },
    safe((args) => json(domain.listFlows(args))),
  )

  server.registerTool(
    'get_flow',
    {
      title: 'Get flow',
      description:
        'Get one flow: who, which project, status, who processed it, and its findings grouped by kind.',
      inputSchema: { flowId: z.string() },
      annotations: { readOnlyHint: true },
    },
    safe(({ flowId }) => {
      const flow = domain.getFlow(flowId)
      const findings = domain.listFindings({ flowId })
      const byKind = Object.groupBy(findings, (f) => f.kind)
      const hint =
        flow.status === 'unprocessed'
          ? 'This flow has not been processed. Offer to process it; if the user agrees, call start_processing.'
          : undefined
      return json({ flow, findings: byKind, hint })
    }),
  )

  server.registerTool(
    'get_flow_events',
    {
      title: 'Get flow events',
      description:
        'Page through the raw capture timeline of a flow. Each event has a seq; pass the last seq you saw as afterSeq to get the next page.',
      inputSchema: {
        flowId: z.string(),
        afterSeq: z.number().int().optional(),
        limit: z.number().int().max(500).optional().describe('Default 200.'),
        types: z
          .array(
            z.enum([
              'click',
              'input',
              'navigation',
              'network',
              'transcript',
              'screenshot',
              'marker',
            ]),
          )
          .optional(),
      },
      annotations: { readOnlyHint: true },
    },
    safe(({ flowId, afterSeq, limit, types }) => {
      const events = domain.getFlowEvents(flowId, { afterSeq, limit: limit ?? 200, types })
      const last = events.at(-1)
      return json({
        events,
        nextAfterSeq: events.length === (limit ?? 200) && last ? last.seq : null,
      })
    }),
  )

  server.registerTool(
    'list_findings',
    {
      title: 'List findings',
      description:
        'List findings (steps, use cases, business rules, pain points, improvements, slow APIs, artifacts) for a project or flow.',
      inputSchema: {
        projectId: z.string().optional(),
        flowId: z.string().optional(),
        kind: FindingKind.optional(),
      },
      annotations: { readOnlyHint: true },
    },
    safe((args) => json(domain.listFindings(args))),
  )

  /* --------------------------- processing --------------------------- */

  server.registerTool(
    'start_processing',
    {
      title: 'Start processing a flow',
      description:
        'Claim an unprocessed flow and get the instructions for analyzing it, plus the transcript and an overview of the capture. Call this before writing findings.',
      inputSchema: { flowId: z.string() },
    },
    safe(({ flowId }) => {
      const flow = domain.claimFlow(flowId, actor())
      const transcript = domain.getFlowEvents(flowId, { types: ['transcript'], limit: 1000 })
      const firstPage = domain.getFlowEvents(flowId, { limit: 200 })
      return json({
        instructions: PROCESSING_INSTRUCTIONS,
        flow: {
          id: flow.id,
          project: flow.project,
          participant: flow.participant,
          startUrl: flow.startUrl,
          startedAt: flow.startedAt,
          endedAt: flow.endedAt,
          eventCount: flow.eventCount,
          claimExpiresAt: flow.claimExpiresAt,
        },
        transcript: transcript.map((e) => ({
          seq: e.seq,
          t: e.t,
          text: (e.payload as { text: string }).text,
        })),
        events: firstPage,
        more:
          flow.eventCount > firstPage.length
            ? 'Use get_flow_events with afterSeq to read the rest.'
            : null,
      })
    }),
  )

  const findingTool = (
    name: string,
    kind: FindingKind,
    title: string,
    description: string,
    data: z.ZodObject,
  ) =>
    server.registerTool(
      name,
      { title, description, inputSchema: { ...common, ...data.shape } },
      safe((args: Record<string, unknown>) => {
        const { flowId, title, body, eventRefs, model, ...rest } = args as z.infer<
          z.ZodObject<typeof common>
        > &
          Record<string, unknown>
        const id = domain.addFinding(
          { flowId, kind, title, body, eventRefs, model, data: rest },
          actor(),
        )
        return json({ id })
      }),
    )

  findingTool(
    'add_step',
    'step',
    'Add step',
    'Record one step the user took in the flow.',
    StepData,
  )
  findingTool(
    'add_use_case',
    'use_case',
    'Add use case',
    'Record a use case (a goal the user accomplishes).',
    UseCaseData,
  )
  findingTool(
    'add_business_rule',
    'business_rule',
    'Add business rule',
    'Record a business rule seen in, or stated during, the flow.',
    BusinessRuleData,
  )
  findingTool(
    'add_pain_point',
    'pain_point',
    'Add pain point',
    'Record where the user struggled or complained. Quote the transcript.',
    PainPointData,
  )
  findingTool(
    'add_improvement',
    'improvement',
    'Add improvement',
    'Record a concrete improvement idea, linked to the pain points it fixes.',
    ImprovementData,
  )
  findingTool(
    'flag_slow_api',
    'slow_api',
    'Flag slow API call',
    'Record a slow or blocking backend call.',
    SlowApiData,
  )
  findingTool(
    'save_artifact',
    'artifact',
    'Save artifact',
    'Save a spec, mockup or diagram you produced so the team sees it in the console.',
    ArtifactData,
  )

  server.registerTool(
    'complete_processing',
    {
      title: 'Complete processing',
      description:
        'Mark a flow processed once all findings are written. Records your model, the developer and the time.',
      inputSchema: {
        flowId: z.string(),
        model: z.string().describe('Your exact model name, e.g. "Claude Opus 5.5".'),
        title: z
          .string()
          .max(200)
          .describe('Short name for the flow, e.g. "Create customer invoice".'),
        summary: z
          .string()
          .max(2000)
          .describe('2 to 4 sentences: what the user did and the main findings.'),
      },
    },
    safe(({ flowId, ...input }) => {
      const flow = domain.completeProcessing(flowId, input, actor())
      return json({
        ok: true,
        status: flow.status,
        processed: `Processed ${flow.processedAt} by ${flow.processedByModel}, run by ${flow.processedBy?.displayName ?? user.username}`,
      })
    }),
  )

  /* ----------------------------- prompts ---------------------------- */

  server.registerPrompt(
    'process_flow',
    {
      title: 'Process a flow',
      description: 'Analyze an unprocessed ModFactory flow and write the results back.',
      argsSchema: { flowId: z.string() },
    },
    ({ flowId }) => ({
      messages: [{ role: 'user', content: { type: 'text', text: PROCESS_FLOW_PROMPT(flowId) } }],
    }),
  )

  return server
}
