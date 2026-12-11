import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { ArrowUpRight, FolderKanban, Plus } from 'lucide-react'
import { useState } from 'react'
import { Link, Navigate, useNavigate, useSearchParams } from 'react-router'
import {
  Button,
  Card,
  Empty,
  ErrorText,
  Field,
  Input,
  PageHeader,
  Spinner,
} from '../components/ui.tsx'
import { api, type Project } from '../lib/api.ts'
import { useCurrentProjectId } from '../lib/currentProject.ts'
import { timeAgo } from '../lib/format.ts'
import { WELCOME_SKIPPED_KEY } from './Welcome.tsx'

const useProjects = () =>
  useQuery({
    queryKey: ['projects'],
    queryFn: () => api.get<{ projects: Project[] }>('/projects').then((r) => r.projects),
  })

/** `/`: back to the project you were in, or straight into the only one; otherwise the list. */
export function Home() {
  const currentId = useCurrentProjectId()
  const projects = useProjects()
  if (projects.isPending) return <Spinner />
  const list = projects.data ?? []
  const target = list.find((p) => p.id === currentId) ?? (list.length === 1 ? list[0] : undefined)
  if (target) return <Navigate to={`/projects/${target.id}/flows`} replace />
  return <ProjectsPage />
}

export function ProjectsPage() {
  const [search, setSearch] = useSearchParams()
  const [creating, setCreatingState] = useState(() => search.has('new'))
  const setCreating = (on: boolean) => {
    setCreatingState(on)
    if (!on && search.has('new')) setSearch({}, { replace: true })
  }
  // "New project" in the sidebar, while this page is already open.
  if (search.has('new') && !creating) setCreatingState(true)
  const projects = useProjects()

  // A brand-new server goes straight into the setup wizard, unless the admin skipped it.
  if (projects.data?.length === 0 && !localStorage.getItem(WELCOME_SKIPPED_KEY)) {
    return <Navigate to="/welcome" replace />
  }

  return (
    <>
      <PageHeader
        title="Projects"
        sub="One project per legacy app you're modernizing."
        action={
          !creating && (
            <Button onClick={() => setCreating(true)}>
              <Plus className="size-4" /> New project
            </Button>
          )
        }
      />
      {creating && <NewProject onCancel={() => setCreating(false)} />}
      {projects.isPending ? (
        <Spinner />
      ) : projects.data?.length ? (
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {projects.data.map((p) => (
            <Link key={p.id} to={`/projects/${p.id}/flows`} className="group">
              <Card className="h-full p-4 transition group-hover:border-accent/50">
                <div className="flex items-start justify-between gap-2">
                  <h3 className="font-medium">{p.name}</h3>
                  <ArrowUpRight className="size-4 text-muted opacity-0 transition group-hover:opacity-100" />
                </div>
                {p.targetUrl && (
                  <div className="mt-1 truncate font-mono text-xs text-muted">{p.targetUrl}</div>
                )}
                <div className="mt-4 flex gap-3 text-xs text-muted">
                  <span>
                    {p.flowCount ?? 0} flow{p.flowCount === 1 ? '' : 's'} · {p.captureCount ?? 0}{' '}
                    capture{p.captureCount === 1 ? '' : 's'}
                  </span>
                  <span>Created {timeAgo(p.createdAt)}</span>
                </div>
              </Card>
            </Link>
          ))}
        </div>
      ) : (
        !creating && (
          <Card>
            <Empty icon={<FolderKanban className="size-6" />} title="No projects yet">
              Create one for the app you're modernizing. To try it out, point it at the sample app,{' '}
              <span className="font-mono text-fg">legacy95.modfactory.dev</span>.
            </Empty>
          </Card>
        )
      )}
    </>
  )
}

function NewProject({ onCancel }: { onCancel: () => void }) {
  const qc = useQueryClient()
  const navigate = useNavigate()
  const create = useMutation({
    mutationFn: (body: { name: string; targetUrl: string }) =>
      api.post<{ project: Project }>('/projects', body).then((r) => r.project),
    onSuccess: (project) => {
      qc.invalidateQueries({ queryKey: ['projects'] })
      navigate(`/projects/${project.id}/flows`)
    },
  })
  return (
    <Card className="mb-6 p-5">
      <form
        className="grid gap-4 sm:grid-cols-2"
        onSubmit={(e) => {
          e.preventDefault()
          const f = new FormData(e.currentTarget)
          create.mutate({
            name: String(f.get('name')),
            targetUrl: String(f.get('targetUrl') ?? ''),
          })
        }}
      >
        <Field label="Name">
          <Input name="name" required autoFocus placeholder="Customer Maintenance" />
        </Field>
        <Field label="Legacy app URL">
          <Input name="targetUrl" type="url" placeholder="https://legacy95.modfactory.dev" />
        </Field>
        <div className="flex items-center gap-2 sm:col-span-2">
          <Button type="submit" loading={create.isPending}>
            Create project
          </Button>
          <Button variant="ghost" onClick={onCancel}>
            Cancel
          </Button>
          <ErrorText error={create.error} />
        </div>
      </form>
    </Card>
  )
}
