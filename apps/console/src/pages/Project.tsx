import type { CaptureStatus, ParticipantAccess } from '@modfactory/shared'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  Bot,
  ExternalLink,
  ListVideo,
  Pencil,
  Plus,
  Puzzle,
  Send,
  UserPlus,
  Users,
  UserX,
  Workflow,
} from 'lucide-react'
import { type ReactNode, useState } from 'react'
import { Link, Navigate, useNavigate, useParams, useSearchParams } from 'react-router'
import { FlowStack } from '../components/FlowStack.tsx'
import { InviteModal } from '../components/InviteModal.tsx'
import {
  Button,
  Card,
  cx,
  Empty,
  ErrorText,
  Input,
  PageHeader,
  Pill,
  Spinner,
  StatusPill,
} from '../components/ui.tsx'
import {
  api,
  type CaptureSummary,
  type FlowSummary,
  type Invite,
  type Participant,
  type Project,
} from '../lib/api.ts'
import { duration, timeAgo, timeUntil } from '../lib/format.ts'
import { useSession } from '../lib/session.ts'
import type { Onboarding } from './Welcome.tsx'

interface ProjectData {
  project: Project
  participants: Participant[]
  flows: FlowSummary[]
  captures: CaptureSummary[]
}

function useProject() {
  const { projectId = '' } = useParams()
  return useQuery({
    queryKey: ['project', projectId],
    queryFn: () => api.get<ProjectData>(`/projects/${projectId}`),
  })
}

/** A project section's page: the section's name, then the project and its app. */
function ProjectPage({
  title,
  action,
  children,
}: {
  title: string
  action?: ReactNode
  children: (data: ProjectData) => ReactNode
}) {
  const q = useProject()
  if (q.isPending) return <Spinner />
  if (q.error) return <ErrorText error={q.error} />
  const { project } = q.data
  return (
    <>
      <PageHeader
        title={title}
        sub={
          <span className="flex flex-wrap items-center gap-x-2">
            <span>{project.name}</span>
            {project.targetUrl && (
              <a
                href={project.targetUrl}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1 font-mono text-xs hover:text-fg"
              >
                {project.targetUrl} <ExternalLink className="size-3" />
              </a>
            )}
          </span>
        }
        action={action}
      />
      {children(q.data)}
    </>
  )
}

/** /projects/:id opens the project's flows. */
export function ProjectIndex() {
  const { projectId = '' } = useParams()
  return <Navigate to={`/projects/${projectId}/flows`} replace />
}

/* -------------------------------- Flows -------------------------------- */

/** The flow manager: the business tasks participants are asked to capture. */
export function ProjectFlowsPage() {
  const { projectId = '' } = useParams()
  const [params, setParams] = useSearchParams()
  const adding = params.get('new') === '1'
  return (
    <FlowStack projectId={projectId}>
      <div className="h-full overflow-y-auto">
        <div className="mx-auto max-w-4xl px-8 py-8">
          <ProjectPage
            title="Flows"
            action={
              !adding && (
                <Button onClick={() => setParams({ new: '1' })}>
                  <Plus className="size-4" /> New flow
                </Button>
              )
            }
          >
            {({ project, flows }) => (
              <>
                {adding && (
                  <NewFlow
                    projectId={project.id}
                    onCancel={() => setParams({}, { replace: true })}
                  />
                )}
                {flows.length === 0 ? (
                  <Card>
                    <Empty icon={<Workflow className="size-6" />} title="No flows yet">
                      A flow is a business task to capture, such as{' '}
                      <span className="text-fg">Add Customer</span>. Create one, then ask
                      participants to capture it. Participants can also pick or name a flow in
                      ModCap when they start recording.
                    </Empty>
                  </Card>
                ) : (
                  !adding && (
                    <Card className="flex items-center gap-3 p-5 text-sm text-muted">
                      <Workflow className="size-5 shrink-0 text-accent" />
                      Pick a flow on the left to see its captures. Tag flows to group them, then
                      filter by tag at the top of the list.
                    </Card>
                  )
                )}
              </>
            )}
          </ProjectPage>
        </div>
      </div>
    </FlowStack>
  )
}

function NewFlow({ projectId, onCancel }: { projectId: string; onCancel: () => void }) {
  const qc = useQueryClient()
  const navigate = useNavigate()
  const [name, setName] = useState('')
  const [description, setDescription] = useState('')
  const create = useMutation({
    mutationFn: () =>
      api.post<{ flow: { id: string } }>(`/projects/${projectId}/flows`, {
        name,
        description: description || null,
      }),
    onSuccess: ({ flow }) => {
      void qc.invalidateQueries({ queryKey: ['project', projectId] })
      navigate(`/flows/${flow.id}`)
    },
  })

  return (
    <Card className="mb-6 p-4">
      <form
        className="space-y-2"
        onSubmit={(e) => {
          e.preventDefault()
          create.mutate()
        }}
      >
        <Input
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder="Add Customer"
          aria-label="Flow name"
          required
          autoFocus
        />
        <Input
          value={description}
          onChange={(e) => setDescription(e.target.value)}
          placeholder="What to capture, e.g. a new customer who calls in (optional)"
          aria-label="Description"
        />
        <div className="flex gap-2">
          <Button type="submit" loading={create.isPending}>
            Create flow
          </Button>
          <Button variant="ghost" onClick={onCancel}>
            Cancel
          </Button>
        </div>
        <ErrorText error={create.error} />
      </form>
    </Card>
  )
}

/* ------------------------------- Captures ------------------------------- */

const STATUS_OPTIONS: { value: CaptureStatus; label: string }[] = [
  { value: 'capturing', label: 'Capturing' },
  { value: 'unprocessed', label: 'Unprocessed' },
  { value: 'processing', label: 'Processing' },
  { value: 'processed', label: 'Processed' },
]

/** The server returns the newest 100 that match. */
const CAPTURE_LIMIT = 100

const selectClass =
  'rounded-lg border border-line bg-panel px-2.5 py-1.5 text-sm text-fg outline-none focus:border-accent'

/** Every capture in the project, newest first, narrowed by flow, participant or status. */
export function ProjectCapturesPage() {
  const { projectId = '' } = useParams()
  const [flowId, setFlowId] = useState('')
  const [participantId, setParticipantId] = useState('')
  const [status, setStatus] = useState('')
  const filters = { projectId, flowId, participantId, status }
  const captures = useQuery({
    queryKey: ['captures', filters],
    queryFn: () => {
      const params = new URLSearchParams(Object.entries(filters).filter(([, v]) => v))
      return api.get<{ captures: CaptureSummary[] }>(`/captures?${params}`).then((r) => r.captures)
    },
  })
  const filtered = !!(flowId || participantId || status)

  return (
    <ProjectPage title="Captures">
      {({ flows, participants, captures: recent }) => (
        <>
          <AiNudge unprocessed={recent.filter((c) => c.status === 'unprocessed').length} />
          <div className="mb-3 flex flex-wrap items-center gap-2">
            <select
              aria-label="Flow"
              value={flowId}
              onChange={(e) => setFlowId(e.target.value)}
              className={selectClass}
            >
              <option value="">All flows</option>
              {flows.map((f) => (
                <option key={f.id} value={f.id}>
                  {f.name}
                </option>
              ))}
            </select>
            <select
              aria-label="Participant"
              value={participantId}
              onChange={(e) => setParticipantId(e.target.value)}
              className={selectClass}
            >
              <option value="">All participants</option>
              {participants.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                  {p.disabledAt ? ' (disabled)' : ''}
                </option>
              ))}
            </select>
            <select
              aria-label="Status"
              value={status}
              onChange={(e) => setStatus(e.target.value)}
              className={selectClass}
            >
              <option value="">Any status</option>
              {STATUS_OPTIONS.map((s) => (
                <option key={s.value} value={s.value}>
                  {s.label}
                </option>
              ))}
            </select>
            {filtered && (
              <Button
                variant="ghost"
                onClick={() => {
                  setFlowId('')
                  setParticipantId('')
                  setStatus('')
                }}
              >
                Clear
              </Button>
            )}
          </div>
          <Card>
            {captures.isPending ? (
              <Spinner />
            ) : captures.error ? (
              <div className="p-4">
                <ErrorText error={captures.error} />
              </div>
            ) : captures.data.length === 0 ? (
              filtered ? (
                <Empty icon={<ListVideo className="size-6" />} title="No captures match" />
              ) : (
                <Empty icon={<ListVideo className="size-6" />} title="No captures yet">
                  Link a participant's browser, then click{' '}
                  <span className="text-fg">Start recording</span> in ModCap. Captures show up here
                  live.
                </Empty>
              )
            ) : (
              <>
                <CaptureTable captures={captures.data} />
                {captures.data.length >= CAPTURE_LIMIT && (
                  <div className="border-t border-line px-4 py-2 text-xs text-muted">
                    Showing the newest {CAPTURE_LIMIT}. Choose a flow or status to see older ones.
                  </div>
                )}
              </>
            )}
          </Card>
        </>
      )}
    </ProjectPage>
  )
}

/** Captures are waiting and this person has never connected an AI: point them at it. */
function AiNudge({ unprocessed }: { unprocessed: number }) {
  const onboarding = useQuery({
    queryKey: ['onboarding'],
    queryFn: () => api.get<Onboarding>('/onboarding'),
    enabled: unprocessed > 0,
  })
  if (unprocessed === 0 || !onboarding.data || onboarding.data.ai) return null
  return (
    <div className="mb-4 flex items-center gap-3 rounded-xl border border-accent/30 bg-accent-soft px-4 py-3 text-sm">
      <Bot className="size-5 shrink-0 text-accent" />
      <span className="min-w-0 flex-1 text-muted">
        {unprocessed} capture{unprocessed === 1 ? ' is' : 's are'} waiting to be processed.
        ModFactory has no AI of its own: connect yours to process them.
      </span>
      <Link to="/connect-ai" className="shrink-0 font-medium text-accent hover:underline">
        Connect your AI
      </Link>
    </div>
  )
}

/** A table of captures. The flow page leaves out the flow column. */
export function CaptureTable({
  captures,
  showFlow = true,
}: {
  captures: CaptureSummary[]
  showFlow?: boolean
}) {
  return (
    <table className="w-full text-sm">
      <thead className="text-left text-xs text-muted">
        <tr className="border-b border-line">
          <th className="px-4 py-2 font-medium">{showFlow ? 'Flow' : 'Capture'}</th>
          <th className="px-4 py-2 font-medium">Participant</th>
          <th className="px-4 py-2 font-medium">Started</th>
          <th className="px-4 py-2 text-right font-medium">Events</th>
          <th className="px-4 py-2 font-medium">Status</th>
        </tr>
      </thead>
      <tbody>
        {captures.map((c) => (
          <tr key={c.id} className="border-b border-line/60 last:border-0 hover:bg-panel-2">
            <td className="px-4 py-2.5">
              <Link to={`/captures/${c.id}`} className="font-medium hover:text-accent">
                {showFlow ? c.flowName : (c.name ?? c.title ?? c.flowName)}
              </Link>
              <div className="text-xs text-muted">
                {showFlow && (c.name ?? c.title) ? `${c.name ?? c.title} · ` : ''}
                {duration(c.startedAt, c.endedAt)}
              </div>
            </td>
            <td className="px-4 py-2.5">
              {c.participantName}
              {c.participantRole && <div className="text-xs text-muted">{c.participantRole}</div>}
            </td>
            <td className="px-4 py-2.5 text-muted">{timeAgo(c.startedAt)}</td>
            <td className="px-4 py-2.5 text-right font-mono text-xs">{c.eventCount}</td>
            <td className="px-4 py-2.5">
              <StatusPill status={c.status} />
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  )
}

/* ----------------------------- Participants ----------------------------- */

const ACCESS: Record<ParticipantAccess, { label: string; cls: string; dot: string }> = {
  not_invited: { label: 'Not invited', cls: 'bg-panel-2 text-muted', dot: 'bg-muted' },
  invited: { label: 'Invited', cls: 'bg-accent-soft text-accent', dot: 'bg-accent' },
  invite_expired: {
    label: 'Invite expired',
    cls: 'bg-amber-500/10 text-amber-700 dark:text-amber-300',
    dot: 'bg-amber-400',
  },
  connected: {
    label: 'Connected',
    cls: 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-300',
    dot: 'bg-emerald-400',
  },
  disabled: { label: 'Disabled', cls: 'bg-panel-2 text-muted', dot: 'bg-muted/50' },
}

function accessDetail(p: Participant): string {
  switch (p.access) {
    case 'invited':
      return p.inviteEmailedTo
        ? `Emailed · expires ${timeUntil(p.inviteExpiresAt)}`
        : `Link expires ${timeUntil(p.inviteExpiresAt)}`
    case 'invite_expired':
      return `Invited ${timeAgo(p.invitedAt)}`
    case 'connected':
      return p.modcapVersion ? `ModCap ${p.modcapVersion}` : `Since ${timeAgo(p.linkedAt)}`
    case 'disabled':
      return `Disabled ${timeAgo(p.disabledAt)}`
    default:
      return ''
  }
}

/** The people whose work is captured, and their ModCap access. */
export function ProjectParticipantsPage() {
  const qc = useQueryClient()
  const { projectId = '' } = useParams()
  const { info } = useSession()
  const installUrl = info?.modcapInstallUrl
  const [showDisabled, setShowDisabled] = useState(false)
  const [open, setOpen] = useState<Invite | null>(null)
  const invite = useMutation({
    mutationFn: (participantId: string) =>
      api.post<Invite>(`/participants/${participantId}/invite`),
    onSuccess: (result) => {
      setOpen(result)
      void qc.invalidateQueries({ queryKey: ['project', projectId] })
    },
  })

  return (
    <ProjectPage
      title="Participants"
      action={
        installUrl && (
          <a href={installUrl} target="_blank" rel="noreferrer">
            <Button variant="outline">
              <Puzzle className="size-3.5" /> Install ModCap
            </Button>
          </a>
        )
      }
    >
      {({ project, participants }) => {
        const disabled = participants.filter((p) => p.disabledAt).length
        const shown = showDisabled ? participants : participants.filter((p) => !p.disabledAt)
        return (
          <>
            <AddParticipant projectId={project.id} onAdded={(p) => invite.mutate(p.id)} />
            <ErrorText error={invite.error} />
            {disabled > 0 && (
              <label className="mb-3 flex w-fit cursor-pointer items-center gap-2 text-sm text-muted hover:text-fg">
                <input
                  type="checkbox"
                  className="accent-accent"
                  checked={showDisabled}
                  onChange={(e) => setShowDisabled(e.target.checked)}
                />
                Show disabled ({disabled})
              </label>
            )}
            <Card>
              {shown.length === 0 ? (
                <Empty icon={<Users className="size-6" />} title="No participants">
                  {disabled > 0
                    ? 'Everyone here is disabled. Show them to enable someone, or add a participant.'
                    : 'A participant is the person whose work you capture. For a first run, add yourself. Each one gets a link that sets up ModCap in their browser.'}
                </Empty>
              ) : (
                <table className="w-full text-sm">
                  <thead className="text-left text-xs text-muted">
                    <tr className="border-b border-line">
                      <th className="px-4 py-2 font-medium">Participant</th>
                      <th className="px-4 py-2 font-medium">Access</th>
                      <th className="px-4 py-2 font-medium">Last seen</th>
                      <th className="px-4 py-2">
                        <span className="sr-only">Actions</span>
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {shown.map((p) => (
                      <ParticipantRow
                        key={p.id}
                        p={p}
                        projectId={project.id}
                        inviting={invite.isPending && invite.variables === p.id}
                        onInvite={() => invite.mutate(p.id)}
                      />
                    ))}
                  </tbody>
                </table>
              )}
            </Card>
            {open && <InviteModal invite={open} onClose={() => setOpen(null)} />}
          </>
        )
      }}
    </ProjectPage>
  )
}

function AddParticipant({
  projectId,
  onAdded,
}: {
  projectId: string
  onAdded: (p: Participant) => void
}) {
  const qc = useQueryClient()
  const [name, setName] = useState('')
  const [role, setRole] = useState('')
  const [email, setEmail] = useState('')
  const add = useMutation({
    mutationFn: () =>
      api.post<{ participant: Participant }>(`/projects/${projectId}/participants`, {
        name,
        role: role || undefined,
        email: email || undefined,
      }),
    onSuccess: ({ participant }) => {
      setName('')
      setRole('')
      setEmail('')
      void qc.invalidateQueries({ queryKey: ['project', projectId] })
      onAdded(participant)
    },
  })

  return (
    <Card className="mb-6 p-4">
      <form
        className="flex flex-wrap items-start gap-2"
        onSubmit={(e) => {
          e.preventDefault()
          add.mutate()
        }}
      >
        <Input
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder="Name, e.g. Susan"
          aria-label="Name"
          className="w-auto min-w-40 flex-1"
          required
        />
        <Input
          value={role}
          onChange={(e) => setRole(e.target.value)}
          placeholder="Role (optional)"
          aria-label="Role"
          className="w-auto min-w-40 flex-1"
        />
        <Input
          type="email"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          placeholder="Email (optional)"
          aria-label="Email"
          className="w-auto min-w-40 flex-1"
        />
        <Button type="submit" variant="outline" className="py-2" loading={add.isPending}>
          <UserPlus className="size-3.5" /> Add and invite
        </Button>
        {add.error && (
          <div className="w-full">
            <ErrorText error={add.error} />
          </div>
        )}
      </form>
    </Card>
  )
}

function ParticipantRow({
  p,
  projectId,
  inviting,
  onInvite,
}: {
  p: Participant
  projectId: string
  inviting: boolean
  onInvite: () => void
}) {
  const qc = useQueryClient()
  const onChange = () => qc.invalidateQueries({ queryKey: ['project', projectId] })
  const disable = useMutation({
    mutationFn: () => api.post(`/participants/${p.id}/disable`),
    onSuccess: onChange,
  })
  const enable = useMutation({
    mutationFn: () => api.post(`/participants/${p.id}/enable`),
    onSuccess: onChange,
  })
  const a = ACCESS[p.access]
  const off = p.access === 'disabled'
  const [editing, setEditing] = useState(false)

  if (editing)
    return <ParticipantEditRow p={p} onDone={() => setEditing(false)} onSaved={onChange} />

  return (
    <tr className="border-b border-line/60 last:border-0">
      <td className={cx('px-4 py-2.5', off && 'text-muted')}>
        <div className="font-medium">{p.name}</div>
        {(p.role || p.email) && (
          <div className="text-xs text-muted">{[p.role, p.email].filter(Boolean).join(' · ')}</div>
        )}
      </td>
      <td className="px-4 py-2.5">
        <Pill className={a.cls} dot={a.dot}>
          {a.label}
        </Pill>
        {accessDetail(p) && <div className="mt-0.5 text-xs text-muted">{accessDetail(p)}</div>}
      </td>
      <td className="px-4 py-2.5 text-muted">{timeAgo(p.lastSeenAt)}</td>
      <td className="px-4 py-2.5">
        <div className="flex items-center justify-end gap-1">
          {off ? (
            <Button variant="outline" onClick={() => enable.mutate()} loading={enable.isPending}>
              Enable
            </Button>
          ) : (
            <>
              <Button
                variant="outline"
                loading={inviting}
                onClick={() =>
                  (p.access !== 'connected' ||
                    confirm(
                      `Invite ${p.name} again? Their current ModCap is disconnected now, and the new link connects it again.`,
                    )) &&
                  onInvite()
                }
              >
                <Send className="size-3.5" />
                {p.access === 'not_invited' ? 'Invite' : 'Invite again'}
              </Button>
              <Button
                variant="ghost"
                title="Edit"
                aria-label={`Edit ${p.name}`}
                onClick={() => setEditing(true)}
              >
                <Pencil className="size-3.5" />
              </Button>
              <Button
                variant="ghost"
                title="Disable"
                aria-label={`Disable ${p.name}`}
                onClick={() =>
                  confirm(
                    `Disable ${p.name}? Their ModCap stops working, their link stops working and open capture requests are cancelled. Their captures stay, and you can enable them later.`,
                  ) && disable.mutate()
                }
                loading={disable.isPending}
              >
                <UserX className="size-3.5" />
              </Button>
            </>
          )}
        </div>
        <ErrorText error={disable.error ?? enable.error} />
      </td>
    </tr>
  )
}

/** Name, role and email, edited in place. */
function ParticipantEditRow({
  p,
  onDone,
  onSaved,
}: {
  p: Participant
  onDone: () => void
  onSaved: () => unknown
}) {
  const [name, setName] = useState(p.name)
  const [role, setRole] = useState(p.role ?? '')
  const [email, setEmail] = useState(p.email ?? '')
  const save = useMutation({
    mutationFn: () =>
      api.patch(`/participants/${p.id}`, { name, role: role || null, email: email || null }),
    onSuccess: async () => {
      await onSaved()
      onDone()
    },
  })
  const form = `edit-${p.id}`

  return (
    <tr className="border-b border-line/60 bg-panel-2/40 last:border-0">
      <td colSpan={3} className="px-4 py-2.5">
        <form
          id={form}
          className="flex flex-wrap gap-2"
          onSubmit={(e) => {
            e.preventDefault()
            save.mutate()
          }}
          onKeyDown={(e) => e.key === 'Escape' && onDone()}
        >
          <Input
            value={name}
            onChange={(e) => setName(e.target.value)}
            aria-label="Name"
            placeholder="Name"
            className="w-auto min-w-32 flex-1"
            required
            autoFocus
          />
          <Input
            value={role}
            onChange={(e) => setRole(e.target.value)}
            aria-label="Role"
            placeholder="Role (optional)"
            className="w-auto min-w-32 flex-1"
          />
          <Input
            type="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            aria-label="Email"
            placeholder="Email (optional)"
            className="w-auto min-w-40 flex-1"
          />
        </form>
        <ErrorText error={save.error} />
      </td>
      <td className="px-4 py-2.5">
        <div className="flex items-center justify-end gap-1">
          <Button type="submit" form={form} loading={save.isPending}>
            Save
          </Button>
          <Button variant="ghost" onClick={onDone}>
            Cancel
          </Button>
        </div>
      </td>
    </tr>
  )
}
