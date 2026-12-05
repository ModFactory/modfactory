import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { ExternalLink, Link2Off, Puzzle, Trash2, UserPlus, Users, Workflow } from 'lucide-react'
import { useState } from 'react'
import { Link, useParams } from 'react-router'
import {
  Button,
  Card,
  CardHeader,
  CopyButton,
  Empty,
  ErrorText,
  Input,
  PageHeader,
  Pill,
  Spinner,
  StatusPill,
} from '../components/ui.tsx'
import { api, type FlowSummary, type Participant, type Project } from '../lib/api.ts'
import { duration, timeAgo } from '../lib/format.ts'
import { useSession } from '../lib/session.ts'

interface ProjectData {
  project: Project
  participants: Participant[]
  flows: FlowSummary[]
}

export function ProjectPage() {
  const { projectId = '' } = useParams()
  const q = useQuery({
    queryKey: ['project', projectId],
    queryFn: () => api.get<ProjectData>(`/projects/${projectId}`),
  })

  if (q.isPending) return <Spinner />
  if (q.error) return <ErrorText error={q.error} />
  const { project, participants, flows } = q.data

  return (
    <>
      <PageHeader
        title={project.name}
        sub={
          project.targetUrl && (
            <a
              href={project.targetUrl}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1 font-mono text-xs hover:text-fg"
            >
              {project.targetUrl} <ExternalLink className="size-3" />
            </a>
          )
        }
      />
      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_360px]">
        <FlowsTable flows={flows} />
        <ParticipantsPanel projectId={project.id} participants={participants} />
      </div>
    </>
  )
}

function FlowsTable({ flows }: { flows: FlowSummary[] }) {
  return (
    <Card className="self-start">
      <CardHeader title="Flows" />
      {flows.length === 0 ? (
        <Empty icon={<Workflow className="size-6" />} title="No flows yet">
          Link a participant's browser, then click <span className="text-fg">Start recording</span>{' '}
          in ModCap. Flows show up here live.
        </Empty>
      ) : (
        <table className="w-full text-sm">
          <thead className="text-left text-xs text-muted">
            <tr className="border-b border-line">
              <th className="px-4 py-2 font-medium">Flow</th>
              <th className="px-4 py-2 font-medium">Participant</th>
              <th className="px-4 py-2 font-medium">Started</th>
              <th className="px-4 py-2 text-right font-medium">Events</th>
              <th className="px-4 py-2 font-medium">Status</th>
            </tr>
          </thead>
          <tbody>
            {flows.map((f) => (
              <tr key={f.id} className="border-b border-line/60 last:border-0 hover:bg-panel-2">
                <td className="px-4 py-2.5">
                  <Link to={`/flows/${f.id}`} className="font-medium hover:text-accent">
                    {f.title ?? <span className="font-mono text-xs text-muted">{f.id}</span>}
                  </Link>
                  <div className="text-xs text-muted">{duration(f.startedAt, f.endedAt)}</div>
                </td>
                <td className="px-4 py-2.5">
                  {f.participantName}
                  {f.participantRole && (
                    <div className="text-xs text-muted">{f.participantRole}</div>
                  )}
                </td>
                <td className="px-4 py-2.5 text-muted">{timeAgo(f.startedAt)}</td>
                <td className="px-4 py-2.5 text-right font-mono text-xs">{f.eventCount}</td>
                <td className="px-4 py-2.5">
                  <StatusPill status={f.status} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </Card>
  )
}

function ParticipantsPanel({
  projectId,
  participants,
}: {
  projectId: string
  participants: Participant[]
}) {
  const qc = useQueryClient()
  const { info } = useSession()
  const [name, setName] = useState('')
  const [role, setRole] = useState('')
  const invalidate = () => qc.invalidateQueries({ queryKey: ['project', projectId] })

  const add = useMutation({
    mutationFn: () =>
      api.post(`/projects/${projectId}/participants`, { name, role: role || undefined }),
    onSuccess: () => {
      setName('')
      setRole('')
      invalidate()
    },
  })

  return (
    <Card className="self-start">
      <CardHeader
        title="Participants"
        action={
          info?.modcapInstallUrl ? (
            <a href={info.modcapInstallUrl} target="_blank" rel="noreferrer">
              <Button variant="outline">
                <Puzzle className="size-3.5" /> Install browser extension
              </Button>
            </a>
          ) : (
            <span
              className="text-xs text-muted"
              title="Each participant's connect link installs and links ModCap in one click."
            >
              <Puzzle className="mr-1 inline size-3.5" />
              Send the connect link
            </span>
          )
        }
      />
      <form
        className="space-y-2 border-b border-line p-4"
        onSubmit={(e) => {
          e.preventDefault()
          add.mutate()
        }}
      >
        <div className="flex gap-2">
          <Input
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="Susan"
            required
          />
          <Input
            value={role}
            onChange={(e) => setRole(e.target.value)}
            placeholder="Accounts Payable"
          />
        </div>
        <Button type="submit" variant="outline" className="w-full" loading={add.isPending}>
          <UserPlus className="size-3.5" /> Add participant
        </Button>
        <ErrorText error={add.error} />
      </form>
      {participants.length === 0 ? (
        <Empty icon={<Users className="size-6" />} title="No participants">
          A participant is the person whose work you capture. For a first run, add yourself.
        </Empty>
      ) : (
        <ul className="divide-y divide-line">
          {participants.map((p) => (
            <ParticipantRow
              key={p.id}
              p={p}
              publicUrl={info?.publicUrl ?? location.origin}
              onChange={invalidate}
            />
          ))}
        </ul>
      )}
    </Card>
  )
}

function ParticipantRow({
  p,
  publicUrl,
  onChange,
}: {
  p: Participant
  publicUrl: string
  onChange: () => void
}) {
  const connectUrl = `${publicUrl}/connect?code=${p.code}`
  const unlink = useMutation({
    mutationFn: () => api.post(`/participants/${p.id}/unlink`),
    onSuccess: onChange,
  })
  const remove = useMutation({
    mutationFn: () => api.del(`/participants/${p.id}`),
    onSuccess: onChange,
  })

  return (
    <li className="space-y-3 p-4">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="truncate font-medium">{p.name}</div>
          {p.role && <div className="truncate text-xs text-muted">{p.role}</div>}
        </div>
        {p.linkedAt ? (
          <Pill className="bg-emerald-500/10 text-emerald-300" dot="bg-emerald-400">
            Connected
          </Pill>
        ) : (
          <Pill className="bg-panel-2 text-muted" dot="bg-muted">
            Waiting
          </Pill>
        )}
      </div>
      <div className="flex items-center justify-between rounded-lg border border-line bg-bg px-3 py-2">
        <span className="font-mono text-xl tracking-[0.3em]">{p.code}</span>
        <span className="text-[11px] text-muted">participant code</span>
      </div>
      <div className="flex flex-wrap items-center gap-1.5">
        <CopyButton text={connectUrl} label="Copy connect link" />
        <a href={connectUrl} target="_blank" rel="noreferrer">
          <Button variant="ghost">
            <ExternalLink className="size-3.5" /> Open
          </Button>
        </a>
        <div className="flex-1" />
        {p.linkedAt && (
          <Button
            variant="ghost"
            title="Unlink this browser"
            onClick={() => unlink.mutate()}
            loading={unlink.isPending}
          >
            <Link2Off className="size-3.5" />
          </Button>
        )}
        <Button
          variant="danger"
          title="Delete participant"
          onClick={() => confirm(`Delete ${p.name} and all their flows?`) && remove.mutate()}
          loading={remove.isPending}
        >
          <Trash2 className="size-3.5" />
        </Button>
      </div>
      {p.linkedAt && (
        <div className="text-xs text-muted">
          Linked {timeAgo(p.linkedAt)}
          {p.lastSeenAt && ` · seen ${timeAgo(p.lastSeenAt)}`}
          {p.modcapVersion && ` · ModCap ${p.modcapVersion}`}
        </div>
      )}
    </li>
  )
}
