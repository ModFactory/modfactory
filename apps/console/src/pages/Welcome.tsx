/**
 * First-run setup wizard. Every step after the admin account is derived from
 * server state (GET /api/onboarding) plus whether ModCap answers on this page,
 * so a refresh, or coming back tomorrow, resumes at the right step.
 */
import type { ConnectConfig } from '@modfactory/shared'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { ArrowRight, Check, Download, ExternalLink, Eye, EyeOff, Puzzle } from 'lucide-react'
import { type FormEvent, type ReactNode, useEffect, useState } from 'react'
import { Link, useNavigate } from 'react-router'
import { Button, CopyButton, ErrorText, Field, Input, Spinner } from '../components/ui.tsx'
import { Status, Steps, WizardFrame } from '../components/Wizard.tsx'
import { api, type Info, type Participant } from '../lib/api.ts'
import { useLiveUpdates } from '../lib/live.ts'
import { compareVersions, isChromium, useModcap } from '../lib/modcap.ts'
import { useSession } from '../lib/session.ts'

const SAMPLE_APP = { name: 'Legacy95 Customer Maintenance', url: 'https://legacy95.modfactory.dev' }
export const WELCOME_SKIPPED_KEY = 'modfactory.welcome.skipped'

interface Onboarding {
  project: { id: string; name: string; targetUrl: string | null } | null
  participant: Participant | null
  latestFlow: { id: string; status: string; eventCount: number; startedAt: string } | null
}

const values = (e: FormEvent<HTMLFormElement>) =>
  Object.fromEntries(new FormData(e.currentTarget)) as Record<string, string>

/* -------------------------------- 1. Admin -------------------------------- */

/** Rendered by the boot gate before anyone is signed in. */
export function AdminStep({ isLocal }: { isLocal: boolean }) {
  const qc = useQueryClient()
  const [show, setShow] = useState(false)
  const setup = useMutation({
    mutationFn: (body: Record<string, string>) => api.post('/setup', body),
    onSuccess: async () => {
      // Land on the rest of the wizard once the app re-renders signed in.
      window.history.replaceState(null, '', '/welcome')
      await qc.invalidateQueries()
    },
  })

  if (!isLocal) {
    return (
      <WizardFrame step="Admin" title="Finish setup on the server">
        <p className="text-sm leading-relaxed text-muted">
          This ModFactory server has no admin yet. For safety, the first admin can only be created
          from the machine running it. Open{' '}
          <code className="font-mono text-fg">http://localhost</code> there, or ask whoever runs it.
        </p>
      </WizardFrame>
    )
  }

  return (
    <WizardFrame
      step="Admin"
      title="Welcome to ModFactory"
      sub="There's no admin yet and you're on this machine, so this server is yours. No AI API key needed, ever."
    >
      <form
        className="space-y-4"
        onSubmit={(e) => {
          e.preventDefault()
          setup.mutate(values(e))
        }}
      >
        <Field label="Your name" hint="Shown next to everything your AI processes.">
          <Input name="displayName" placeholder="Chris Mellor" autoFocus required />
        </Field>
        <Field label="Username">
          <Input name="username" required minLength={2} autoComplete="username" />
        </Field>
        <Field label="Password" hint="At least 8 characters.">
          <div className="relative">
            <Input
              name="password"
              type={show ? 'text' : 'password'}
              required
              minLength={8}
              autoComplete="new-password"
              className="pr-10"
            />
            <button
              type="button"
              onClick={() => setShow((s) => !s)}
              className="absolute inset-y-0 right-0 flex w-10 items-center justify-center text-muted hover:text-fg"
              title={show ? 'Hide password' : 'Show password'}
            >
              {show ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
            </button>
          </div>
        </Field>
        <ErrorText error={setup.error} />
        <Button type="submit" className="w-full py-2.5" loading={setup.isPending}>
          Create admin account <ArrowRight className="size-4" />
        </Button>
      </form>
    </WizardFrame>
  )
}

/* ------------------------------ steps 2 to 7 ------------------------------ */

export function WelcomePage() {
  useLiveUpdates()
  const { info } = useSession()
  const onboarding = useQuery({
    queryKey: ['onboarding'],
    queryFn: () => api.get<Onboarding>('/onboarding'),
  })
  const { project, participant } = onboarding.data ?? {}

  const config: ConnectConfig = {
    v: 1,
    serverUrl: info?.publicUrl ?? location.origin,
    ...(project && { project: { id: project.id, name: project.name } }),
    ...(participant && {
      participant: { name: participant.name, role: participant.role },
      code: participant.code,
    }),
  }
  const modcap = useModcap(config)
  const [verified, setVerified] = useState(false)

  if (onboarding.isPending || !info) return <Spinner />
  if (onboarding.error) return <ErrorText error={onboarding.error} />

  if (!project) return <ProjectStep />
  if (!participant) return <ParticipantStep projectId={project.id} />
  if (!modcap.detected) return <InstallStep info={info} />
  if (!verified && !participant.linkedAt)
    return <VerifyStep info={info} version={modcap.version} onContinue={() => setVerified(true)} />
  if (!participant.linkedAt)
    return <ConnectStep info={info} participant={participant} connect={modcap.connect} />
  return <RecordStep data={onboarding.data} />
}

function SkipLink() {
  return (
    <Link
      to="/"
      onClick={() => localStorage.setItem(WELCOME_SKIPPED_KEY, '1')}
      className="hover:text-fg"
    >
      Skip setup and go to the console
    </Link>
  )
}

/* ------------------------------- 2. Project ------------------------------- */

function ProjectStep() {
  const qc = useQueryClient()
  const [name, setName] = useState('')
  const [url, setUrl] = useState('')
  const create = useMutation({
    mutationFn: () => api.post('/projects', { name, targetUrl: url }),
    onSuccess: () => qc.invalidateQueries(),
  })
  return (
    <WizardFrame
      step="Project"
      title="What app are you modernizing?"
      sub="A project is one legacy app. You'll record people using it."
      footer={<SkipLink />}
    >
      <form
        className="space-y-4"
        onSubmit={(e) => {
          e.preventDefault()
          create.mutate()
        }}
      >
        <Field label="Project name">
          <Input
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="Customer Maintenance"
            required
            autoFocus
          />
        </Field>
        <Field label="App address">
          <Input
            value={url}
            onChange={(e) => setUrl(e.target.value)}
            type="url"
            placeholder="https://erp.example.com"
          />
        </Field>
        <button
          type="button"
          onClick={() => {
            setName(SAMPLE_APP.name)
            setUrl(SAMPLE_APP.url)
          }}
          className="text-xs text-accent hover:underline"
        >
          No app handy? Use our deliberately terrible sample app
        </button>
        <ErrorText error={create.error} />
        <Button type="submit" className="w-full py-2.5" loading={create.isPending}>
          Create project <ArrowRight className="size-4" />
        </Button>
      </form>
    </WizardFrame>
  )
}

/* ----------------------------- 3. Participant ----------------------------- */

function ParticipantStep({ projectId }: { projectId: string }) {
  const { user } = useSession()
  const qc = useQueryClient()
  const add = useMutation({
    mutationFn: (body: Record<string, string>) =>
      api.post(`/projects/${projectId}/participants`, body),
    onSuccess: () => qc.invalidateQueries(),
  })
  return (
    <WizardFrame
      step="Participant"
      title="Who are you recording first?"
      sub="Start with yourself to see how it works. Add the real business users later: they only need a code, no account."
      footer={<SkipLink />}
    >
      <form
        className="space-y-4"
        onSubmit={(e) => {
          e.preventDefault()
          add.mutate(values(e))
        }}
      >
        <Field label="Name">
          <Input name="name" defaultValue={user.displayName ?? user.username} required autoFocus />
        </Field>
        <Field label="Role" hint="Optional. Helps your AI understand whose work it's reading.">
          <Input name="role" placeholder="Accounts Payable" />
        </Field>
        <ErrorText error={add.error} />
        <Button type="submit" className="w-full py-2.5" loading={add.isPending}>
          Add participant <ArrowRight className="size-4" />
        </Button>
      </form>
    </WizardFrame>
  )
}

/* ------------------------------- 4. Install ------------------------------- */

function InstallStep({ info }: { info: Info }) {
  const { storeUrl, downloadUrl, version } = info.modcap
  const chromium = isChromium()
  return (
    <WizardFrame
      step="Install"
      title="Install ModCap"
      sub="ModCap is the Chrome extension that records the flow: clicks, pages, API calls and screenshots."
      footer={<SkipLink />}
    >
      <div className="space-y-6">
        {!chromium && (
          <Status tone="warn">
            ModCap runs in Chrome, Edge, Brave and other Chromium browsers. Open this page in one of
            those.
          </Status>
        )}

        {storeUrl ? (
          <a href={storeUrl} target="_blank" rel="noreferrer" className="block">
            <Button className="w-full py-2.5">
              Add to Chrome <ExternalLink className="size-4" />
            </Button>
          </a>
        ) : downloadUrl ? (
          <>
            <a href={downloadUrl} download className="block">
              <Button className="w-full py-2.5">
                <Download className="size-4" /> Download ModCap {version}
              </Button>
            </a>
            <Steps>
              <span>Open the downloaded zip so it unpacks into a folder.</span>
              <span className="flex flex-wrap items-center gap-2">
                Open <code className="font-mono text-fg">chrome://extensions</code> in a new tab
                <CopyButton
                  text="chrome://extensions"
                  label="Copy"
                  className="px-2 py-0.5 text-xs"
                />
              </span>
              <span>
                Turn on <strong className="text-fg">Developer mode</strong>, top right.
              </span>
              <span>
                Click <strong className="text-fg">Load unpacked</strong> and choose the unpacked
                folder.
              </span>
            </Steps>
          </>
        ) : (
          <Status tone="warn">
            ModCap isn't built on this server. Run{' '}
            <code className="font-mono text-fg">npm run build:modcap</code> and reload.
          </Status>
        )}

        <Status tone="waiting">
          Waiting for ModCap…{' '}
          <span className="text-muted">this page updates when it's installed.</span>
        </Status>
      </div>
    </WizardFrame>
  )
}

/* -------------------------------- 5. Verify ------------------------------- */

function VerifyStep({
  info,
  version,
  onContinue,
}: {
  info: Info
  version: string | null
  onContinue: () => void
}) {
  const expected = info.modcap.version
  const outdated = !!(version && expected && compareVersions(version, expected) < 0)
  return (
    <WizardFrame step="Verify" title="ModCap is installed" footer={<SkipLink />}>
      <div className="space-y-6">
        <div className="flex items-center gap-4 rounded-xl border border-line bg-panel p-4">
          <div className="flex size-11 items-center justify-center rounded-full bg-emerald-400/10">
            <Check className="size-5 text-emerald-400" />
          </div>
          <div>
            <div className="font-medium">ModCap {version}</div>
            <div className="text-sm text-muted">
              {outdated
                ? `This server ships ${expected}.`
                : expected
                  ? 'Up to date with this server.'
                  : 'Detected in this browser.'}
            </div>
          </div>
        </div>

        {outdated && info.modcap.downloadUrl && (
          <Status tone="warn">
            An update is available.{' '}
            <a href={info.modcap.downloadUrl} download className="text-accent hover:underline">
              Download {expected}
            </a>
            , unpack it, then click the reload icon on ModCap in chrome://extensions.
          </Status>
        )}

        <div className="flex gap-3 rounded-xl border border-line p-4 text-sm text-muted">
          <Puzzle className="mt-0.5 size-4 shrink-0" />
          <span>
            Pin it so it's always one click away: click the puzzle piece in Chrome's toolbar, then
            the pin next to ModCap.
          </span>
        </div>

        <Button className="w-full py-2.5" onClick={onContinue}>
          Continue <ArrowRight className="size-4" />
        </Button>
      </div>
    </WizardFrame>
  )
}

/* ------------------------------- 6. Connect ------------------------------- */

function ConnectStep({
  info,
  participant,
  connect,
}: {
  info: Info
  participant: Participant
  connect: () => Promise<{ ok: true } | { ok: false; error: string }>
}) {
  const [state, setState] = useState<{ busy: boolean; error: string | null }>({
    busy: false,
    error: null,
  })
  return (
    <WizardFrame
      step="Connect"
      title="Connect ModCap to this server"
      sub="ModCap gets the server address and your participant code from this page. It will ask you to confirm in its own window, so no other website can point it somewhere else."
      footer={<SkipLink />}
    >
      <div className="space-y-6">
        <dl className="divide-y divide-line rounded-xl border border-line bg-panel text-sm">
          <Row label="Server">
            <span className="font-mono">{info.publicUrl}</span>
          </Row>
          <Row label="Participant">
            {participant.name}
            {participant.role && <span className="text-muted"> · {participant.role}</span>}
          </Row>
          <Row label="Code">
            <span className="font-mono tracking-widest">{participant.code}</span>
          </Row>
        </dl>

        {state.error && <p className="text-sm text-red-400">{state.error}</p>}

        <Button
          className="w-full py-2.5"
          loading={state.busy}
          onClick={async () => {
            setState({ busy: true, error: null })
            const result = await connect()
            // On success the server publishes participant.linked; the live stream moves us on.
            setState({ busy: false, error: result.ok ? null : result.error })
          }}
        >
          Connect ModCap
        </Button>
        {state.busy && (
          <p className="text-center text-xs text-muted">
            Click <strong className="text-fg">Connect</strong> in the ModCap window that just
            opened.
          </p>
        )}
      </div>
    </WizardFrame>
  )
}

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-4 px-4 py-3">
      <dt className="text-muted">{label}</dt>
      <dd className="min-w-0 truncate text-right">{children}</dd>
    </div>
  )
}

/* -------------------------------- 7. Record ------------------------------- */

function RecordStep({ data }: { data: Onboarding }) {
  const navigate = useNavigate()
  const { project, latestFlow } = data
  const flow = latestFlow
  const appUrl = project?.targetUrl

  useEffect(() => localStorage.removeItem(WELCOME_SKIPPED_KEY), [])

  return (
    <WizardFrame
      step="Record"
      title="You're ready. Record your first flow."
      sub="Do a real task the way you normally would, and say out loud what you're doing and why. The complaints are the good part."
      footer={
        <Link to={project ? `/projects/${project.id}` : '/'} className="hover:text-fg">
          Go to the console
        </Link>
      }
    >
      <div className="space-y-6">
        <Steps>
          <span className="flex flex-wrap items-center gap-2">
            Open the app you want to capture
            {appUrl && (
              <a
                href={appUrl}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1 text-accent hover:underline"
              >
                {new URL(appUrl).host} <ExternalLink className="size-3" />
              </a>
            )}
          </span>
          <span>
            Click the ModCap icon in the toolbar, then{' '}
            <strong className="text-fg">Start flow</strong>.
          </span>
          <span>Work through the task, explaining as you go.</span>
          <span>
            Click <strong className="text-fg">Stop flow</strong> when you're done. ModCap gives you
            a link to view it here.
          </span>
        </Steps>

        {!flow ? (
          <Status tone="waiting">Waiting for your first flow…</Status>
        ) : flow.status === 'capturing' ? (
          <Status tone="live">
            Recording · <span className="font-mono">{flow.eventCount}</span> events so far
          </Status>
        ) : (
          <div className="space-y-3">
            <Status tone="ok">
              Flow captured · <span className="font-mono">{flow.eventCount}</span> events
            </Status>
            <Button className="w-full py-2.5" onClick={() => navigate(`/flows/${flow.id}`)}>
              View your flow <ArrowRight className="size-4" />
            </Button>
          </div>
        )}
      </div>
    </WizardFrame>
  )
}
