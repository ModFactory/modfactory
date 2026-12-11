import { z } from 'zod'

/**
 * Findings are what a developer's AI writes back after processing a capture.
 * Each kind has its own MCP tool and input schema, so every processed capture
 * has the same shape no matter which model did the work.
 */

/** Sequence numbers of the capture events a finding is about. Links findings to the timeline. */
export const EventRefs = z
  .array(z.number().int().nonnegative())
  .default([])
  .describe('Sequence numbers (seq) of the capture events this finding is about.')

export const StepData = z.object({
  order: z.number().int().nonnegative().describe('Position of this step in the capture, from 1.'),
  action: z.string().describe('What the user did, e.g. "Opens the Customers folder in the tree".'),
  screen: z.string().optional().describe('Screen or page name where it happened.'),
})

export const UseCaseData = z.object({
  actor: z.string().describe('Who performs it, e.g. "Accounts Payable clerk".'),
  goal: z.string().describe('What they are trying to get done.'),
  preconditions: z.array(z.string()).default([]),
  mainFlow: z.array(z.string()).describe('Ordered steps of the happy path.'),
  alternateFlows: z.array(z.string()).default([]),
})

export const BusinessRuleData = z.object({
  rule: z
    .string()
    .describe('The rule stated plainly, e.g. "Invoices over $10k need a second approver".'),
  source: z
    .enum(['observed', 'stated', 'inferred'])
    .describe('observed in the UI/API, stated by the participant, or inferred by you.'),
  confidence: z.enum(['low', 'medium', 'high']),
})

export const PainPointData = z.object({
  quote: z.string().optional().describe('What the participant said, verbatim from the transcript.'),
  severity: z.enum(['low', 'medium', 'high']),
  category: z
    .enum([
      'navigation',
      'data-entry',
      'performance',
      'error',
      'confusion',
      'missing-feature',
      'other',
    ])
    .default('other'),
})

export const ImprovementData = z.object({
  addresses: z.array(z.string()).default([]).describe('Finding ids of pain points this would fix.'),
  effort: z.enum(['small', 'medium', 'large']).optional(),
  impact: z.enum(['low', 'medium', 'high']).optional(),
})

export const SlowApiData = z.object({
  method: z.string(),
  endpoint: z.string().describe('URL or path template, e.g. /api/invoices/:id'),
  durationMs: z.number().nonnegative(),
  notes: z.string().optional(),
})

export const ArtifactData = z.object({
  format: z.enum(['markdown', 'html', 'json', 'mermaid', 'text']).default('markdown'),
  content: z.string().describe('The full artifact body: a spec, a mockup, a diagram.'),
  artifactType: z.enum(['spec', 'mockup', 'diagram', 'other']).default('spec'),
})

/**
 * Diagrams: three Mermaid snippets per capture, made by the developer's AI and pasted
 * into GitHub, Jira, Confluence or Notion. Each save is a new version; old ones stay.
 */
export const DIAGRAM_TYPES = {
  user_journey: { label: 'User journey', keyword: 'journey' },
  friction_flowchart: { label: 'Friction flowchart', keyword: 'flowchart' },
  api_sequence: { label: 'API sequence', keyword: 'sequenceDiagram' },
} as const

export type DiagramType = keyof typeof DIAGRAM_TYPES
export const DiagramType = z.enum(Object.keys(DIAGRAM_TYPES) as [DiagramType, ...DiagramType[]])

/** Links one element of a diagram to the capture events it came from. */
export const DiagramElement = z.object({
  ref: z
    .string()
    .min(1)
    .max(300)
    .describe(
      'Which element: the node id for a flowchart node (e.g. "N3"), or the exact text of a journey task or sequence message.',
    ),
  eventRefs: z
    .array(z.number().int().nonnegative())
    .min(1)
    .describe('Seq numbers of the capture events this element came from.'),
})
export type DiagramElement = z.infer<typeof DiagramElement>

export const DiagramData = z.object({
  diagramType: DiagramType,
  mermaid: z.string().min(1).max(50_000).describe('Mermaid source, without ``` fences.'),
  elements: z.array(DiagramElement).min(1).max(500),
  /** Set by the server: 1 for the first diagram of this type on this capture, then 2, 3... */
  version: z.number().int().positive().default(1),
})

export const FINDING_KINDS = {
  step: StepData,
  use_case: UseCaseData,
  business_rule: BusinessRuleData,
  pain_point: PainPointData,
  improvement: ImprovementData,
  slow_api: SlowApiData,
  artifact: ArtifactData,
  diagram: DiagramData,
} as const

export type FindingKind = keyof typeof FINDING_KINDS
export const FindingKind = z.enum(Object.keys(FINDING_KINDS) as [FindingKind, ...FindingKind[]])

export type FindingData<K extends FindingKind> = z.infer<(typeof FINDING_KINDS)[K]>
