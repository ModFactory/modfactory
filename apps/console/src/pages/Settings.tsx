import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { AlertTriangle } from 'lucide-react'
import { type ReactNode, useState } from 'react'
import {
  Button,
  Card,
  CardHeader,
  CopyButton,
  ErrorText,
  Field,
  Input,
  PageHeader,
  Spinner,
} from '../components/ui.tsx'
import { api } from '../lib/api.ts'
import { useSession } from '../lib/session.ts'

interface Storage {
  dataDir: string
  projects: number
  participants: number
  flows: number
  captures: number
  findings: number
  users: number
}

type Scope = 'project-data' | 'everything'
const PHRASE: Record<Scope, string> = {
  'project-data': 'delete project data',
  everything: 'reset modfactory',
}

/** Browser-side wizard state belongs to the old server contents: clear it on reset. */
function clearLocalState() {
  for (const store of [localStorage, sessionStorage]) {
    for (const key of Object.keys(store)) if (key.startsWith('modfactory.')) store.removeItem(key)
  }
}

export function SettingsPage() {
  const { user, info } = useSession()
  const storage = useQuery({
    queryKey: ['admin-storage'],
    queryFn: () => api.get<Storage>('/admin/storage'),
    enabled: user.role === 'owner',
  })

  if (user.role !== 'owner') {
    return (
      <>
        <PageHeader title="Settings" />
        <Card className="p-5 text-sm text-muted">Only the owner can change server settings.</Card>
      </>
    )
  }

  const s = storage.data
  return (
    <>
      <PageHeader title="Settings" sub="This ModFactory server." />
      <div className="max-w-3xl space-y-6">
        <Card>
          <CardHeader title="Server" />
          <dl className="divide-y divide-line text-sm">
            <Row label="Address" value={info?.publicUrl} copy />
            <Row label="MCP endpoint" value={info?.mcpUrl} copy />
            <Row label="Version" value={info ? `v${info.version}` : undefined} />
            <Row label="Data folder" value={s?.dataDir} copy />
          </dl>
        </Card>

        <Card className="border-red-500/40">
          <CardHeader
            title={
              <span className="flex items-center gap-2 text-red-700 dark:text-red-400">
                <AlertTriangle className="size-4" /> Danger zone
              </span>
            }
          />
          {!s ? (
            <Spinner />
          ) : (
            <div className="divide-y divide-line">
              <DangerAction
                scope="project-data"
                title="Delete all project data"
                description={
                  <>
                    Deletes {plural(s.projects, 'project')}, {plural(s.participants, 'participant')}
                    , {plural(s.flows, 'flow')}, {plural(s.captures, 'capture')},{' '}
                    {plural(s.findings, 'finding')} and every screenshot. Accounts and AI tokens
                    stay. Linked ModCap extensions will need a new code.
                  </>
                }
                button="Delete project data…"
              />
              <DangerAction
                scope="everything"
                title="Reset ModFactory"
                description={
                  <>
                    Deletes everything, including {plural(s.users, 'account')} and every AI token,
                    and starts the setup wizard from the beginning. Connected AIs and ModCap
                    extensions stop working until they're set up again.
                  </>
                }
                button="Reset ModFactory…"
              />
            </div>
          )}
        </Card>
      </div>
    </>
  )
}

function DangerAction({
  scope,
  title,
  description,
  button,
}: {
  scope: Scope
  title: string
  description: ReactNode
  button: string
}) {
  const qc = useQueryClient()
  const [open, setOpen] = useState(false)
  const [confirm, setConfirm] = useState('')
  const [password, setPassword] = useState('')
  const [done, setDone] = useState(false)
  const reset = useMutation({
    mutationFn: () => api.post('/admin/reset', { scope, password, confirm }),
    onSuccess: async () => {
      clearLocalState()
      if (scope === 'everything') {
        // Signed out and back to first-run setup: reload from the top.
        window.location.href = '/'
        return
      }
      setOpen(false)
      setConfirm('')
      setPassword('')
      setDone(true)
      await qc.invalidateQueries()
    },
  })
  const phrase = PHRASE[scope]

  return (
    <div className="space-y-4 p-5">
      <div className="flex items-start justify-between gap-6">
        <div className="space-y-1">
          <div className="text-sm font-medium">{title}</div>
          <p className="text-sm text-muted">{description}</p>
          {done && (
            <p className="text-sm text-emerald-700 dark:text-emerald-400">
              Done. All project data was deleted.
            </p>
          )}
        </div>
        {!open && (
          <Button
            variant="outline"
            className="shrink-0 border-red-500/40 text-red-700 dark:text-red-400 hover:border-red-500"
            onClick={() => {
              setOpen(true)
              setDone(false)
            }}
          >
            {button}
          </Button>
        )}
      </div>

      {open && (
        <form
          className="space-y-3 rounded-lg border border-red-500/30 bg-red-500/5 p-4"
          onSubmit={(e) => {
            e.preventDefault()
            reset.mutate()
          }}
        >
          <Field label={`Type "${phrase}" to confirm`}>
            <Input
              value={confirm}
              onChange={(e) => setConfirm(e.target.value)}
              autoFocus
              autoComplete="off"
              spellCheck={false}
            />
          </Field>
          <Field label="Your password">
            <Input
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              autoComplete="current-password"
            />
          </Field>
          <ErrorText error={reset.error} />
          <div className="flex justify-end gap-2">
            <Button variant="ghost" onClick={() => setOpen(false)}>
              Cancel
            </Button>
            <Button
              type="submit"
              className="bg-red-600 hover:bg-red-500"
              disabled={confirm.trim().toLowerCase() !== phrase || !password}
              loading={reset.isPending}
            >
              {scope === 'everything' ? 'Reset everything' : 'Delete project data'}
            </Button>
          </div>
        </form>
      )}
    </div>
  )
}

function Row({ label, value, copy }: { label: string; value?: string; copy?: boolean }) {
  return (
    <div className="flex items-center gap-4 px-4 py-3">
      <dt className="w-32 shrink-0 text-muted">{label}</dt>
      <dd className="min-w-0 flex-1 truncate font-mono text-[13px]">{value ?? '…'}</dd>
      {copy && value && <CopyButton text={value} className="px-2 py-0.5 text-xs" />}
    </div>
  )
}

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`
