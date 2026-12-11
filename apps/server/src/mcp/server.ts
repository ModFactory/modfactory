import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js'
import {
  ArtifactData,
  BusinessRuleData,
  CaptureStatus,
  DIAGRAM_TYPES,
  DiagramElement,
  DiagramType,
  EventRefs,
  FindingKind,
  ImprovementData,
  PainPointData,
  SlowApiData,
  StepData,
  UseCaseData,
} from '@modfactory/shared'
import { z } from 'zod'
import { config } from '../config.ts'
import * as diagrams from '../diagrams.ts'
import * as domain from '../domain.ts'
import type { AuthedUser } from '../http/auth.ts'
import { VERSION } from '../version.ts'
import {
  diagramInstructions,
  GENERATE_DIAGRAMS_PROMPT,
  PROCESS_CAPTURE_PROMPT,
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

const captureId = z.string().describe('The capture, e.g. cap_...')

const common = {
  captureId: z.string().describe('The capture this finding belongs to, e.g. cap_...'),
  title: z.string().min(1).max(200).describe('Short, specific title.'),
  body: z.string().optional().describe('Longer explanation in markdown, if useful.'),
  eventRefs: EventRefs,
  model: z.string().describe('Your exact model name, e.g. "Claude Opus 5.5".'),
}

/** The transcript and the first page of events: what an AI needs to start on a capture. */
function captureOverview(captureId: string, eventCount: number) {
  const transcript = domain.getCaptureEvents(captureId, { types: ['transcript'], limit: 1000 })
  const events = domain.getCaptureEvents(captureId, { limit: 200 })
  return {
    transcript: transcript.map((e) => ({
      seq: e.seq,
      t: e.t,
      text: (e.payload as { text: string }).text,
    })),
    events,
    more:
      eventCount > events.length ? 'Use get_capture_events with afterSeq to read the rest.' : null,
  }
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
      const { projectCount, flowCount, captureCounts, openRequests } = domain.serverStats()
      const total = Object.values(captureCounts).reduce((a, b) => a + b, 0)
      const next =
        projectCount === 0
          ? 'The server is empty. In the browser, finish the ModFactory setup: create a project, install ModCap, and capture a first flow. Then ask me to "show flows".'
          : total === 0
            ? 'Nothing captured yet. In ModCap (click its toolbar icon), pick a flow and click Start recording; or ask participants to capture a flow from its page in the console. Then ask me to "show flows".'
            : captureCounts.unprocessed > 0
              ? `${captureCounts.unprocessed} capture(s) are waiting to be processed. Ask me to "process the latest capture", or to process a flow by name.`
              : 'Everything is processed. Ask me about the findings, e.g. "what were the biggest pain points?"'
      return json({
        hello: `Connected to ModFactory as ${user.displayName ?? user.username}.`,
        server: { url: config.publicUrl, version: VERSION },
        client: actor().client ?? null,
        projects: projectCount,
        flows: flowCount,
        captures: captureCounts,
        openCaptureRequests: openRequests,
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
        'List flows: the named business tasks participants capture, e.g. "Add Customer", with how many captures each has and how many are unprocessed. Use this for "show flows".',
      inputSchema: { projectId: z.string().optional() },
      annotations: { readOnlyHint: true },
    },
    safe((args) => json(domain.listFlows(args))),
  )

  server.registerTool(
    'get_flow',
    {
      title: 'Get flow',
      description:
        'Get one flow: its description, its captures (one per participant recording, with status) and the capture requests still open.',
      inputSchema: { flowId: z.string().describe('The flow, e.g. flw_...') },
      annotations: { readOnlyHint: true },
    },
    safe(({ flowId }) => {
      const flow = domain.getFlow(flowId)
      const captures = domain.listCaptures({ flowId })
      const unprocessed = captures.filter((c) => c.status === 'unprocessed').length
      const hint = unprocessed
        ? `${unprocessed} capture(s) of this flow are unprocessed. Offer to process them; if the user agrees, call start_processing for each, one capture at a time.`
        : undefined
      return json({
        flow,
        captures,
        openRequests: domain.listRequests({ flowId, open: true }),
        hint,
      })
    }),
  )

  server.registerTool(
    'list_captures',
    {
      title: 'List captures',
      description:
        "List captures, newest first. A capture is one participant's recording of a flow. Filter by flow or status; unprocessed captures are waiting for an AI to analyze them.",
      inputSchema: {
        projectId: z.string().optional(),
        flowId: z.string().optional(),
        status: CaptureStatus.optional(),
        limit: z.number().int().max(200).optional(),
      },
      annotations: { readOnlyHint: true },
    },
    safe((args) => json(domain.listCaptures(args))),
  )

  server.registerTool(
    'get_capture',
    {
      title: 'Get capture',
      description:
        'Get one capture: its flow, who recorded it, status, who processed it, and its findings grouped by kind.',
      inputSchema: { captureId },
      annotations: { readOnlyHint: true },
    },
    safe(({ captureId }) => {
      const capture = domain.getCapture(captureId)
      const findings = domain.listFindings({ captureId })
      const byKind = Object.groupBy(findings, (f) => f.kind)
      const hint =
        capture.status === 'unprocessed'
          ? 'This capture has not been processed. Offer to process it; if the user agrees, call start_processing.'
          : undefined
      return json({ capture, findings: byKind, hint })
    }),
  )

  server.registerTool(
    'get_capture_events',
    {
      title: 'Get capture events',
      description:
        'Page through the raw timeline of a capture. Each event has a seq; pass the last seq you saw as afterSeq to get the next page.',
      inputSchema: {
        captureId,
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
    safe(({ captureId, afterSeq, limit, types }) => {
      const events = domain.getCaptureEvents(captureId, { afterSeq, limit: limit ?? 200, types })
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
        'List findings (steps, use cases, business rules, pain points, improvements, slow APIs, artifacts, diagrams) for a project, a flow (all its captures) or one capture.',
      inputSchema: {
        projectId: z.string().optional(),
        flowId: z.string().optional(),
        captureId: z.string().optional(),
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
      title: 'Start processing a capture',
      description:
        'Claim an unprocessed capture and get the instructions for analyzing it, plus the transcript and an overview of the recording. Call this before writing findings. Process one capture at a time.',
      inputSchema: { captureId },
    },
    safe(({ captureId }) => {
      const capture = domain.claimCapture(captureId, actor())
      return json({
        instructions: PROCESSING_INSTRUCTIONS,
        diagramInstructions: diagramInstructions(),
        capture: {
          id: capture.id,
          flow: capture.flow,
          request: capture.request,
          project: capture.project,
          participant: capture.participant,
          startUrl: capture.startUrl,
          startedAt: capture.startedAt,
          endedAt: capture.endedAt,
          eventCount: capture.eventCount,
          claimExpiresAt: capture.claimExpiresAt,
        },
        ...captureOverview(captureId, capture.eventCount),
      })
    }),
  )

  /* ----------------------------- diagrams --------------------------- */

  server.registerTool(
    'start_diagrams',
    {
      title: 'Start making diagrams for a capture',
      description:
        "Get the instructions for drawing a capture's diagrams (user journey, friction flowchart, API sequence), with the transcript, the first page of events, the findings so far and the diagram versions already saved. Use when the user asks to make, remake or regenerate diagrams. Processing a capture with start_processing includes the same instructions.",
      inputSchema: {
        captureId,
        diagramTypes: z
          .array(DiagramType)
          .optional()
          .describe('Only these diagrams, e.g. when asked to remake one. Default: all three.'),
      },
    },
    safe(({ captureId, diagramTypes }) => {
      const capture = domain.getCapture(captureId)
      if (capture.status === 'capturing')
        throw new domain.DomainError(
          'This capture is still recording. Try again when it stops.',
          409,
        )
      const wanted = diagramTypes?.length ? diagramTypes : DiagramType.options
      const findings = domain
        .listFindings({ captureId })
        .filter((f) => f.kind !== 'diagram')
        .map(({ id, kind, title, data, eventRefs }) => ({ id, kind, title, data, eventRefs }))
      return json({
        instructions: diagramInstructions(),
        make: wanted.map((type) => ({ diagramType: type, label: DIAGRAM_TYPES[type].label })),
        capture: {
          id: capture.id,
          flow: capture.flow,
          title: capture.title,
          summary: capture.summary,
          project: capture.project,
          participant: capture.participant,
          status: capture.status,
          eventCount: capture.eventCount,
        },
        existingVersions: diagrams.listDiagramVersions(captureId),
        findings,
        ...captureOverview(captureId, capture.eventCount),
      })
    }),
  )

  server.registerTool(
    'save_diagram',
    {
      title: 'Save diagram',
      description:
        'Save one Mermaid diagram of a capture as a new version. It is checked first: Mermaid syntax, every element linked to real events, no captured data, readable in light and dark themes. If it returns problems, fix all of them and call it again with the whole corrected diagram.',
      inputSchema: {
        captureId,
        diagramType: DiagramType,
        title: z.string().min(1).max(200).describe('Short title, e.g. "Edit a player\'s team".'),
        mermaid: z.string().min(1).max(50_000).describe('Mermaid source, without ``` fences.'),
        elements: z
          .array(DiagramElement)
          .min(1)
          .max(500)
          .describe('One entry per flowchart node, journey task or sequence message.'),
        body: z.string().max(2000).optional().describe('One or two sentences on what it shows.'),
        model: common.model,
      },
    },
    safe(async (input) => {
      const { id, version } = await diagrams.saveDiagram(input, actor())
      return json({
        id,
        diagramType: input.diagramType,
        version,
        saved: `Saved ${DIAGRAM_TYPES[input.diagramType].label} v${version}.`,
        view: `${config.publicUrl}/captures/${input.captureId}#diagrams`,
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
        const { captureId, title, body, eventRefs, model, ...rest } = args as z.infer<
          z.ZodObject<typeof common>
        > &
          Record<string, unknown>
        const id = domain.addFinding(
          { captureId, kind, title, body, eventRefs, model, data: rest },
          actor(),
        )
        return json({ id })
      }),
    )

  findingTool(
    'add_step',
    'step',
    'Add step',
    'Record one step the user took in the capture.',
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
    'Record a business rule seen in, or stated during, the capture.',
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
        'Mark a capture processed once all findings are written. Records your model, the developer and the time.',
      inputSchema: {
        captureId,
        model: z.string().describe('Your exact model name, e.g. "Claude Opus 5.5".'),
        title: z
          .string()
          .max(200)
          .describe(
            'Short title for what this capture shows, e.g. "Create customer invoice, with approval".',
          ),
        summary: z
          .string()
          .max(2000)
          .describe('2 to 4 sentences: what the user did and the main findings.'),
      },
    },
    safe(({ captureId, ...input }) => {
      const capture = domain.completeProcessing(captureId, input, actor())
      return json({
        ok: true,
        status: capture.status,
        processed: `Processed ${capture.processedAt} by ${capture.processedByModel}, run by ${capture.processedBy?.displayName ?? user.username}`,
      })
    }),
  )

  /* ----------------------------- prompts ---------------------------- */

  server.registerPrompt(
    'generate_diagrams',
    {
      title: 'Make diagrams for a capture',
      description:
        "Draw a capture's user journey, friction flowchart and API sequence diagram, and save them to ModFactory.",
      argsSchema: { captureId: z.string() },
    },
    ({ captureId }) => ({
      messages: [
        { role: 'user', content: { type: 'text', text: GENERATE_DIAGRAMS_PROMPT(captureId) } },
      ],
    }),
  )

  server.registerPrompt(
    'process_capture',
    {
      title: 'Process a capture',
      description: 'Analyze an unprocessed ModFactory capture and write the results back.',
      argsSchema: { captureId: z.string() },
    },
    ({ captureId }) => ({
      messages: [
        { role: 'user', content: { type: 'text', text: PROCESS_CAPTURE_PROMPT(captureId) } },
      ],
    }),
  )

  return server
}
