import { z } from 'zod'

/**
 * Findings are what a developer's AI writes back after processing a flow.
 * Each kind has its own MCP tool and input schema, so every processed flow
 * has the same shape no matter which model did the work.
 */

/** Sequence numbers of the capture events a finding is about. Links findings to the timeline. */
export const EventRefs = z
  .array(z.number().int().nonnegative())
  .default([])
  .describe('Sequence numbers (seq) of the capture events this finding is about.')

export const StepData = z.object({
  order: z.number().int().nonnegative().describe('Position of this step in the flow, from 1.'),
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

export const FINDING_KINDS = {
  step: StepData,
  use_case: UseCaseData,
  business_rule: BusinessRuleData,
  pain_point: PainPointData,
  improvement: ImprovementData,
  slow_api: SlowApiData,
  artifact: ArtifactData,
} as const

export type FindingKind = keyof typeof FINDING_KINDS
export const FindingKind = z.enum(Object.keys(FINDING_KINDS) as [FindingKind, ...FindingKind[]])

export type FindingData<K extends FindingKind> = z.infer<(typeof FINDING_KINDS)[K]>
