import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { ListVideo, Pencil, Send, Trash2, X } from 'lucide-react'
import { useState } from 'react'
import { Link, Navigate, useNavigate, useParams } from 'react-router'
import { FlowStack, TagEditor } from '../components/FlowStack.tsx'
import {
  Button,
  Card,
  CardHeader,
  cx,
  Empty,
  ErrorText,
  Input,
  PageHeader,
  RequestStatusPill,
  Spinner,
} from '../components/ui.tsx'
import {
  api,
  type CaptureRequest,
  type CaptureSummary,
  type Flow,
  type Participant,
} from '../lib/api.ts'
import { useRememberProject } from '../lib/currentProject.ts'
import { timeAgo } from '../lib/format.ts'
import { CaptureTable } from './Project.tsx'

interface FlowData {
  flow: Flow
  captures: CaptureSummary[]
  requests: CaptureRequest[]
  participants: Participant[]
}

const isOpen = (r: CaptureRequest) => r.status === 'pending' || r.status === 'in_progress'

/** One flow: who has been asked to capture it, and the captures so far. */
export function FlowPage() {
  const { flowId = '' } = useParams()
  const q = useQuery({
    queryKey: ['flow', flowId],
    queryFn: () => api.get<FlowData>(`/flows/${flowId}`),
    enabled: !flowId.startsWith('cap_'),
  })
  useRememberProject(q.data?.flow.project.id)

  // ModCap 0.2 links to /flows/<capture id>: those are captures now.
  if (flowId.startsWith('cap_')) return <Navigate to={`/captures/${flowId}`} replace />
  if (q.isPending) return <Spinner />
  if (q.error) return <ErrorText error={q.error} />
  const { flow, captures, requests } = q.data
  const participants = q.data.participants.filter((p) => !p.disabledAt)

  return (
    <FlowStack projectId={flow.project.id} flowId={flow.id} flowName={flow.name}>
      <div className="h-full overflow-y-auto">
        <div className="mx-auto max-w-6xl px-8 py-8">
          <FlowHeader flow={flow} empty={captures.length === 0} />
          <div className="-mt-3 mb-6">
            <TagEditor flow={flow} />
          </div>
          <OverviewPlaceholder />
          <FlowBody
            flow={flow}
            captures={captures}
            requests={requests}
            participants={participants}
          />
        </div>
      </div>
    </FlowStack>
  )
}

/** Where the flow's overview goes once it is specced: what its captures add up to. */
function OverviewPlaceholder() {
  return (
    <div className="mb-6 rounded-xl border border-dashed border-line px-5 py-6 text-sm text-muted">
      <div className="mb-1 font-medium text-fg">Flow overview</div>
      Coming soon: this flow across all its captures. Until then, open a capture below to see its
      timeline and findings.
    </div>
  )
}

function FlowBody({
  flow,
  captures,
  requests,
  participants,
}: {
  flow: Flow
  captures: CaptureSummary[]
  requests: CaptureRequest[]
  participants: Participant[]
}) {
  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_360px]">
      <Card className="self-start">
        <CardHeader title={`Captures (${captures.length})`} />
        {captures.length === 0 ? (
          <Empty icon={<ListVideo className="size-6" />} title="Not captured yet">
            Ask participants to capture it. When they click the ModCap toolbar icon they see your
            request, and the icon shows a red badge until they do.
          </Empty>
        ) : (
          <CaptureTable captures={captures} showFlow={false} />
        )}
      </Card>
      <div className="space-y-6">
        <RequestForm flow={flow} participants={participants} requests={requests} />
        {requests.length > 0 && <Requests flowId={flow.id} requests={requests} />}
      </div>
    </div>
  )
}

function FlowHeader({ flow, empty }: { flow: Flow; empty: boolean }) {
  const qc = useQueryClient()
  const navigate = useNavigate()
  const [editing, setEditing] = useState(false)
  const [name, setName] = useState(flow.name)
  const [description, setDescription] = useState(flow.description ?? '')
  const save = useMutation({
    mutationFn: () =>
      api.patch(`/flows/${flow.id}`, { name, description: description.trim() || null }),
    onSuccess: () => {
      setEditing(false)
      void qc.invalidateQueries({ queryKey: ['flow', flow.id] })
      void qc.invalidateQueries({ queryKey: ['project', flow.projectId] })
    },
  })
  const remove = useMutation({
    mutationFn: () => api.del(`/flows/${flow.id}`),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['project', flow.projectId] })
      navigate(`/projects/${flow.projectId}`)
    },
  })

  if (editing)
    return (
      <form
        className="mb-6 max-w-xl space-y-2"
        onSubmit={(e) => {
          e.preventDefault()
          save.mutate()
        }}
      >
        <Input
          value={name}
          onChange={(e) => setName(e.target.value)}
          aria-label="Flow name"
          required
          autoFocus
        />
        <Input
          value={description}
          onChange={(e) => setDescription(e.target.value)}
          placeholder="What to capture (optional)"
          aria-label="Description"
        />
        <div className="flex gap-2">
          <Button type="submit" loading={save.isPending}>
            Save
          </Button>
          <Button variant="ghost" onClick={() => setEditing(false)}>
            Cancel
          </Button>
        </div>
        <ErrorText error={save.error} />
      </form>
    )

  return (
    <PageHeader
      title={flow.name}
      sub={flow.description ?? 'A business task for participants to capture.'}
      action={
        <div className="flex gap-1">
          <Button variant="ghost" onClick={() => setEditing(true)}>
            <Pencil className="size-3.5" /> Edit
          </Button>
          {empty && (
            <Button
              variant="danger"
              title="Delete this flow"
              loading={remove.isPending}
              onClick={() => confirm(`Delete the flow "${flow.name}"?`) && remove.mutate()}
            >
              <Trash2 className="size-3.5" />
            </Button>
          )}
          <ErrorText error={remove.error} />
        </div>
      }
    />
  )
}

/** Pick participants and send them a capture request. */
function RequestForm({
  flow,
  participants,
  requests,
}: {
  flow: Flow
  participants: Participant[]
  requests: CaptureRequest[]
}) {
  const qc = useQueryClient()
  const [picked, setPicked] = useState<ReadonlySet<string>>(new Set())
  const [note, setNote] = useState('')
  const waiting = new Set(requests.filter(isOpen).map((r) => r.participantId))
  const send = useMutation({
    mutationFn: () =>
      api.post(`/flows/${flow.id}/requests`, {
        participantIds: [...picked],
        note: note.trim() || null,
      }),
    onSuccess: () => {
      setPicked(new Set())
      setNote('')
      void qc.invalidateQueries({ queryKey: ['flow', flow.id] })
      void qc.invalidateQueries({ queryKey: ['project', flow.projectId] })
    },
  })
  const toggle = (id: string) => {
    const next = new Set(picked)
    if (next.has(id)) next.delete(id)
    else next.add(id)
    setPicked(next)
  }

  return (
    <Card>
      <CardHeader title="Ask to capture" />
      {participants.length === 0 ? (
        <p className="p-4 text-sm text-muted">
          This project has no participants yet.{' '}
          <Link
            to={`/projects/${flow.projectId}/participants`}
            className="text-accent hover:underline"
          >
            Add one
          </Link>{' '}
          first.
        </p>
      ) : (
        <form
          className="space-y-3 p-4"
          onSubmit={(e) => {
            e.preventDefault()
            send.mutate()
          }}
        >
          <ul className="space-y-1">
            {participants.map((p) => {
              const asked = waiting.has(p.id)
              return (
                <li key={p.id}>
                  <label
                    className={cx(
                      'flex items-center gap-2.5 rounded-lg px-2 py-1.5 text-sm',
                      asked ? 'opacity-60' : 'cursor-pointer hover:bg-panel-2',
                    )}
                  >
                    <input
                      type="checkbox"
                      className="accent-accent"
                      checked={asked || picked.has(p.id)}
                      disabled={asked}
                      onChange={() => toggle(p.id)}
                    />
                    <span className="min-w-0 flex-1 truncate">
                      {p.name}
                      {p.role && <span className="text-muted"> · {p.role}</span>}
                    </span>
                    <span className="shrink-0 text-xs text-muted">
                      {asked ? 'asked' : p.access === 'connected' ? '' : 'not connected yet'}
                    </span>
                  </label>
                </li>
              )
            })}
          </ul>
          <Input
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder="Note for them, e.g. start from the Customers screen (optional)"
            aria-label="Note"
          />
          <Button type="submit" className="w-full" disabled={!picked.size} loading={send.isPending}>
            <Send className="size-3.5" />
            {picked.size > 1 ? `Ask ${picked.size} participants` : 'Ask to capture'}
          </Button>
          <ErrorText error={send.error} />
          <p className="text-xs text-muted">
            ModCap shows the request with a red badge on its toolbar icon until they capture it.
          </p>
        </form>
      )}
    </Card>
  )
}

function Requests({ flowId, requests }: { flowId: string; requests: CaptureRequest[] }) {
  // Newest first, so a fresh request is at the top.
  const sorted = [...requests].sort((a, b) => b.createdAt.localeCompare(a.createdAt))
  return (
    <Card>
      <CardHeader title="Requests" />
      <ul className="divide-y divide-line">
        {sorted.map((r) => (
          <RequestRow key={r.id} flowId={flowId} r={r} />
        ))}
      </ul>
    </Card>
  )
}

function RequestRow({ flowId, r }: { flowId: string; r: CaptureRequest }) {
  const qc = useQueryClient()
  const cancel = useMutation({
    mutationFn: () => api.post(`/requests/${r.id}/cancel`),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['flow', flowId] }),
  })
  return (
    <li className="space-y-1 p-4 text-sm">
      <div className="flex items-center gap-2">
        <span className="min-w-0 flex-1 truncate font-medium">{r.participantName}</span>
        <RequestStatusPill status={r.status} />
        {r.status === 'pending' && (
          <Button
            variant="ghost"
            title="Cancel this request"
            loading={cancel.isPending}
            onClick={() => cancel.mutate()}
            className="px-1.5"
          >
            <X className="size-3.5" />
          </Button>
        )}
      </div>
      {r.note && <p className="text-xs text-muted">“{r.note}”</p>}
      <div className="text-xs text-muted">
        Asked {timeAgo(r.createdAt)}
        {r.requestedBy && ` by ${r.requestedBy}`}
        {r.status !== 'pending' && ` · ${r.status.replace('_', ' ')} ${timeAgo(r.updatedAt)}`}
        {r.captureId && r.status === 'captured' && (
          <>
            {' · '}
            <Link to={`/captures/${r.captureId}`} className="text-accent hover:underline">
              view capture
            </Link>
          </>
        )}
      </div>
      <ErrorText error={cancel.error} />
    </li>
  )
}
