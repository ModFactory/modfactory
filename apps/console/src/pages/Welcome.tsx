/**
 * First-run setup wizard:
 *   admin → your AI → project → participant → install ModCap → verify → connect → microphone →
 *   record → process.
 *
 * The developer's AI comes first on purpose: it's the instant win, and it frames ModFactory
 * as a tool for *their* AI. The wizard comes back to the AI at the end to process the capture.
 *
 * Steps are derived from server state (GET /api/onboarding) plus whether ModCap answers on
 * this page, so a refresh, or coming back tomorrow, resumes at the right step.
 */
import type { ConnectConfig } from '@modfactory/shared'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  ArrowRight,
  Check,
  Download,
  ExternalLink,
  Eye,
  EyeOff,
  Mic,
  Puzzle,
  Sparkles,
} from 'lucide-react'
import { type FormEvent, type ReactNode, useEffect, useRef, useState } from 'react'
import { Link, useNavigate } from 'react-router'
import {
  Button,
  CodeBlock,
  CopyButton,
  cx,
  ErrorText,
  Field,
  Input,
  Spinner,
} from '../components/ui.tsx'
import { Status, Steps, WizardFrame } from '../components/Wizard.tsx'
import { AI_CLIENTS } from '../lib/aiClients.ts'
import { api, type Info, type Invite, type Participant } from '../lib/api.ts'
import { clientLabel, isRecent, timeAgo } from '../lib/format.ts'
import { useLiveUpdates } from '../lib/live.ts'
import { compareVersions, isChromium, useModcap } from '../lib/modcap.ts'
import { useSession } from '../lib/session.ts'

const SAMPLE_APP = { name: 'Legacy95 Customer Maintenance', url: 'https://legacy95.modfactory.dev' }
export const WELCOME_SKIPPED_KEY = 'modfactory.welcome.skipped'

export interface Onboarding {
  ai: { tokenId: string; name: string; lastUsedAt: string | null; client: string | null } | null
  project: { id: string; name: string; targetUrl: string | null } | null
  participant: Participant | null
  latestCapture: {
    id: string
    flowId: string
    status: string
    eventCount: number
    startedAt: string
    processedByModel: string | null
    findingCount: number
  } | null
}

/** Per-user flag: the "Your AI" step was finished or skipped. */
const aiStepKey = (userId: string) => `modfactory.welcome.ai.${userId}`
/** Per-user flag: the microphone step was finished or skipped. */
const micStepKey = (userId: string) => `modfactory.welcome.mic.${userId}`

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
  // A one-time connect link, made when the Connect step opens. ModCap reads it from the page.
  const [inviteCode, setInviteCode] = useState<string | null>(null)

  const config: ConnectConfig = {
    v: 1,
    serverUrl: info?.publicUrl ?? location.origin,
    ...(project && { project: { id: project.id, name: project.name } }),
    ...(participant && {
      participant: { name: participant.name, role: participant.role },
      ...(inviteCode && { code: inviteCode }),
    }),
  }
  const modcap = useModcap(config)
  const [verified, setVerified] = useState(false)
  const { user } = useSession()
  const [aiDone, setAiDone] = useState(() => !!localStorage.getItem(aiStepKey(user.id)))
  const finishAi = (how: 'done' | 'skipped') => {
    localStorage.setItem(aiStepKey(user.id), how)
    setAiDone(true)
  }
  const [micDone, setMicDone] = useState(() => !!localStorage.getItem(micStepKey(user.id)))
  const finishMic = (how: 'done' | 'skipped') => {
    localStorage.setItem(micStepKey(user.id), how)
    setMicDone(true)
  }

  if (onboarding.isPending || !info) return <Spinner />
  if (onboarding.error) return <ErrorText error={onboarding.error} />

  const { ai, latestCapture } = onboarding.data
  if (!aiDone) return <AiStep ai={ai} onDone={finishAi} />
  if (!project) return <ProjectStep />
  if (!participant) return <ParticipantStep projectId={project.id} />
  if (!modcap.detected) return <InstallStep info={info} />
  if (!verified && !participant.linkedAt)
    return <VerifyStep info={info} version={modcap.version} onContinue={() => setVerified(true)} />
  if (!participant.linkedAt)
    return (
      <ConnectStep
        info={info}
        participant={participant}
        linked={!!modcap.linked}
        connect={modcap.connect}
        codeReady={!!inviteCode}
        onCode={setInviteCode}
      />
    )
  const recording = !latestCapture || latestCapture.status === 'capturing'
  if (recording && !micDone && latestCapture?.status !== 'capturing')
    return <MicStep info={info} modcap={modcap} onDone={finishMic} />
  if (recording) return <RecordStep data={onboarding.data} micLabel={modcap.micLabel} />
  return <ProcessStep data={onboarding.data} />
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
      sub="Start with yourself to see how it works. Add the real business users later: they only need a link, no account."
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
      sub="ModCap is the Chrome extension that records the work: clicks, pages, API calls and screenshots."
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
          <>
            <a href={storeUrl} target="_blank" rel="noreferrer" className="block">
              <Button className="w-full py-2.5">
                Add to Chrome from the Chrome Web Store <ExternalLink className="size-4" />
              </Button>
            </a>
            {downloadUrl && (
              <details className="text-sm text-muted">
                <summary className="cursor-pointer hover:text-fg">
                  Can't use the Chrome Web Store? Load this server's copy instead
                </summary>
                <div className="mt-3 space-y-3">
                  <UnpackedInstall downloadUrl={downloadUrl} version={version} />
                </div>
              </details>
            )}
          </>
        ) : downloadUrl ? (
          <UnpackedInstall downloadUrl={downloadUrl} version={version} />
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

/** ModCap as built on this server: a zip to load unpacked, for when the store isn't an option. */
function UnpackedInstall({
  downloadUrl,
  version,
}: {
  downloadUrl: string
  version: string | null
}) {
  return (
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
          <CopyButton text="chrome://extensions" label="Copy" className="px-2 py-0.5 text-xs" />
        </span>
        <span>
          Turn on <strong className="text-fg">Developer mode</strong>, top right.
        </span>
        <span>
          Click <strong className="text-fg">Load unpacked</strong> and choose the unpacked folder.
        </span>
      </Steps>
    </>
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
            <Check className="size-5 text-emerald-700 dark:text-emerald-400" />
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

        {outdated && info.modcap.storeUrl && (
          <Status tone="warn">
            Chrome updates ModCap from the Chrome Web Store on its own, usually within a few hours
            of a release. To update now: in chrome://extensions turn on Developer mode and click{' '}
            <strong className="text-fg">Update</strong>.
          </Status>
        )}
        {outdated && !info.modcap.storeUrl && info.modcap.downloadUrl && (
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
  linked,
  connect,
  codeReady,
  onCode,
}: {
  info: Info
  participant: Participant
  /** ModCap is already linked somewhere (another participant, or another ModFactory). */
  linked: boolean
  connect: () => Promise<{ ok: true } | { ok: false; error: string }>
  codeReady: boolean
  onCode: (code: string) => void
}) {
  const asked = useRef(false)
  const invite = useMutation({
    mutationFn: () => api.post<Invite>(`/participants/${participant.id}/invite`),
    onSuccess: (r) => onCode(r.code),
  })
  // Once per visit to this step: each invite replaces the last, so don't make two.
  // biome-ignore lint/correctness/useExhaustiveDependencies: runs once, guarded by the ref
  useEffect(() => {
    if (asked.current) return
    asked.current = true
    invite.mutate()
  }, [])
  const [state, setState] = useState<{ busy: boolean; error: string | null }>({
    busy: false,
    error: null,
  })
  return (
    <WizardFrame
      step="Connect"
      title="Connect ModCap to this server"
      sub="ModCap gets the server address and a one-time connect link from this page. It will ask you to confirm in its own window, so no other website can point it somewhere else."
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
        </dl>

        {linked && (
          <p className="text-sm text-muted">
            ModCap is already connected. It connects to one ModFactory at a time, so connecting it
            here replaces that connection. If you run another ModFactory on this computer, reconnect
            ModCap from that one when you go back to it.
          </p>
        )}

        {state.error && <p className="text-sm text-red-700 dark:text-red-400">{state.error}</p>}
        <ErrorText error={invite.error} />

        <Button
          className="w-full py-2.5"
          loading={state.busy}
          disabled={!codeReady}
          onClick={async () => {
            setState({ busy: true, error: null })
            const result = await connect()
            // On success the server publishes participant.linked; the live stream moves us on.
            setState({ busy: false, error: result.ok ? null : result.error })
            // A link works once: if this one was spent or refused, have a fresh one ready.
            if (!result.ok) invite.mutate()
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

/* ------------------------------ 8. Microphone ----------------------------- */

function MicStep({
  info,
  modcap,
  onDone,
}: {
  info: Info
  modcap: ReturnType<typeof useModcap>
  onDone: (how: 'done' | 'skipped') => void
}) {
  const { mic, micLabel } = modcap
  return (
    <WizardFrame
      step="Microphone"
      title="Let ModCap hear you"
      sub="While you record, talk through what you're doing. ModCap writes out what you say on your own computer and sends only the words, lined up with your clicks. Your voice is never sent or stored."
      footer={
        <button type="button" className="hover:text-fg" onClick={() => onDone('skipped')}>
          Record without my voice
        </button>
      }
    >
      <div className="space-y-6">
        {mic === undefined ? (
          <Status tone="warn">
            This copy of ModCap can't record voice yet.{' '}
            {info.modcap.downloadUrl && (
              <>
                <a href={info.modcap.downloadUrl} download className="text-accent hover:underline">
                  Download the latest ModCap
                </a>
                , unpack it over the old folder, then click the reload icon on ModCap in
                chrome://extensions.
              </>
            )}
          </Status>
        ) : mic === 'ready' ? (
          <Status tone="ok">
            Microphone ready
            {micLabel && <span className="text-muted"> · {micLabel}</span>}
          </Status>
        ) : mic === 'off' ? (
          <Status tone="warn">Voice recording is turned off in ModCap.</Status>
        ) : mic === 'blocked' ? (
          <Status tone="warn">Chrome is blocking ModCap from using the microphone.</Status>
        ) : (
          <Status tone="waiting">ModCap can't hear you yet.</Status>
        )}

        {mic !== undefined && mic !== 'ready' && (
          <Steps>
            <span>
              Click <strong className="text-fg">Set up microphone</strong>. A small ModCap window
              opens.
            </span>
            <span>
              Click <strong className="text-fg">Allow microphone</strong>, then{' '}
              <strong className="text-fg">Allow</strong> when Chrome asks.
            </span>
            <span>
              Your computer's default microphone is already picked. Change it if you use a headset.
            </span>
            <span>
              Click <strong className="text-fg">Test my microphone</strong> and say a sentence.
            </span>
          </Steps>
        )}

        {mic === 'ready' ? (
          <div className="space-y-3">
            <Button className="w-full py-2.5" onClick={() => onDone('done')}>
              Continue <ArrowRight className="size-4" />
            </Button>
            <button
              type="button"
              onClick={modcap.openMicSetup}
              className="w-full text-center text-xs text-muted hover:text-fg"
            >
              Change microphone or test again
            </button>
          </div>
        ) : (
          mic !== undefined && (
            <Button className="w-full py-2.5" onClick={modcap.openMicSetup}>
              <Mic className="size-4" />
              {mic === 'off' ? 'Turn voice recording on' : 'Set up microphone'}
            </Button>
          )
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

/* ------------------------------- 2. Your AI ------------------------------- */

/** One token per browser session, even if the step re-mounts (or StrictMode runs effects twice). */
/** Keyed by user: after a reset there's a new owner, and the old token is gone. */
const wizardTokenKey = (userId: string) => `modfactory.welcome.token.${userId}`
const tokenRequests = new Map<string, Promise<string>>()
function wizardToken(userId: string): Promise<string> {
  const saved = sessionStorage.getItem(wizardTokenKey(userId))
  if (saved) return Promise.resolve(saved)
  let request = tokenRequests.get(userId)
  if (!request) {
    request = api.post<{ token: string }>('/tokens', { name: 'Created in setup' }).then((r) => {
      sessionStorage.setItem(wizardTokenKey(userId), r.token)
      return r.token
    })
    tokenRequests.set(userId, request)
  }
  return request
}

/** Re-render every few seconds so "connected just now" stays honest. */
function useTick(ms = 10_000) {
  const [, setN] = useState(0)
  useEffect(() => {
    const t = setInterval(() => setN((n) => n + 1), ms)
    return () => clearInterval(t)
  }, [ms])
}

const HELLO_PROMPT = 'Say hello to ModFactory'
/** The AI client the developer picked, so the instructions stay on it. */
const AI_CLIENT_KEY = 'modfactory.welcome.aiClient'

function AiStep({
  ai,
  onDone,
}: {
  ai: Onboarding['ai']
  onDone: (how: 'done' | 'skipped') => void
}) {
  const connected = !!ai?.lastUsedAt
  return (
    <WizardFrame
      step="Your AI"
      title="First, connect your AI"
      sub="ModFactory has no AI of its own. Yours does the thinking, with your model and your tokens, and every result is credited to you. Connect it now and it'll have work waiting in a few minutes."
      footer={
        !connected && (
          <button type="button" onClick={() => onDone('skipped')} className="hover:text-fg">
            Skip for now, I'll connect it later
          </button>
        )
      }
    >
      <div className="space-y-6">
        <AiConnectPanel ai={ai} />
        <Button className="w-full py-2.5" disabled={!connected} onClick={() => onDone('done')}>
          {connected ? 'Continue' : 'Waiting for your AI…'}{' '}
          {connected && <ArrowRight className="size-4" />}
        </Button>
      </div>
    </WizardFrame>
  )
}

/** Client picker, setup command with a token baked in, the first prompt, and live presence. */
function AiConnectPanel({ ai }: { ai: Onboarding['ai'] }) {
  const { info, user } = useSession()
  const [clientId, setClientIdState] = useState(
    () => localStorage.getItem(AI_CLIENT_KEY) ?? AI_CLIENTS[0]?.id,
  )
  const setClientId = (id: string) => {
    localStorage.setItem(AI_CLIENT_KEY, id)
    setClientIdState(id)
  }
  const client = AI_CLIENTS.find((c) => c.id === clientId) ?? AI_CLIENTS[0]
  const token = useQuery({
    queryKey: ['wizard-token', user.id],
    queryFn: () => wizardToken(user.id),
    staleTime: Infinity,
  })
  const mcpUrl = info?.mcpUrl ?? `${location.origin}/mcp`

  return (
    <div className="space-y-5">
      <div className="space-y-2">
        <div className="text-sm font-medium">Which AI do you use?</div>
        <div
          role="tablist"
          aria-label="Your AI"
          className="flex flex-wrap gap-1 rounded-lg border border-line bg-panel p-1"
        >
          {AI_CLIENTS.map((c) => (
            <button
              key={c.id}
              type="button"
              role="tab"
              aria-selected={c.id === clientId}
              onClick={() => setClientId(c.id)}
              className={cx(
                'flex-1 rounded-md px-2.5 py-1.5 text-xs font-medium whitespace-nowrap transition',
                c.id === clientId ? 'bg-panel-2 text-fg shadow' : 'text-muted hover:text-fg',
              )}
            >
              {c.label.replace(' / JSON', '').replace(' / Copilot', '')}
            </button>
          ))}
        </div>
      </div>

      {client && (
        <Steps>
          <div className="space-y-2">
            <div>
              {client.file ? (
                <>
                  Add this to <span className="font-mono text-fg">{client.file}</span>
                </>
              ) : (
                'Run this in your terminal'
              )}
            </div>
            {token.data ? (
              <CodeBlock code={client.snippet(mcpUrl, token.data, HELLO_PROMPT)} wrap />
            ) : token.error ? (
              <ErrorText error={token.error} />
            ) : (
              <div className="h-16 animate-pulse rounded-lg border border-line bg-bg" />
            )}
          </div>
          {client.launched ? (
            <div>{client.launched}</div>
          ) : (
            <div className="space-y-2">
              <div>{client.restart}</div>
              <PromptRow text={HELLO_PROMPT} />
            </div>
          )}
        </Steps>
      )}

      <DeveloperCard ai={ai} />
    </div>
  )
}

function DeveloperCard({ ai }: { ai: Onboarding['ai'] }) {
  useTick()
  const { user } = useSession()
  const name = user.displayName ?? user.username
  const active = isRecent(ai?.lastUsedAt)
  const seen = !!ai?.lastUsedAt
  return (
    <div
      className={cx(
        'flex items-center gap-3 rounded-xl border p-3.5 transition-colors duration-500',
        active ? 'border-emerald-500/40 bg-emerald-500/5' : 'border-line bg-panel',
      )}
    >
      <div className="flex size-9 shrink-0 items-center justify-center rounded-full bg-accent-soft text-sm font-semibold text-accent">
        {name.slice(0, 1).toUpperCase()}
      </div>
      <div className="min-w-0 flex-1">
        <div className="truncate text-sm font-medium">{name}</div>
        <div className="truncate text-xs text-muted">
          {seen
            ? `${clientLabel(ai?.client) ?? 'Your AI'} · last seen ${timeAgo(ai?.lastUsedAt)}`
            : 'Waiting for your AI to say hello…'}
        </div>
      </div>
      <span className="relative flex size-2.5">
        {!seen && (
          <span className="absolute inline-flex size-full animate-ping rounded-full bg-accent opacity-60" />
        )}
        <span
          className={cx(
            'relative inline-flex size-2.5 rounded-full',
            active ? 'bg-emerald-400' : seen ? 'bg-muted' : 'bg-accent',
          )}
        />
      </span>
      <span
        className={cx(
          'text-xs font-medium',
          active ? 'text-emerald-700 dark:text-emerald-400' : 'text-muted',
        )}
      >
        {active ? 'Connected' : seen ? 'Idle' : ''}
      </span>
    </div>
  )
}

/** Something to say to your AI, with a copy button. */
function PromptRow({ text }: { text: string }) {
  return (
    <div className="flex items-center gap-2 rounded-lg border border-line bg-bg py-1.5 pr-1.5 pl-3">
      <Sparkles className="size-3.5 shrink-0 text-accent" />
      <span className="min-w-0 flex-1 font-mono text-[13px] leading-snug">{text}</span>
      <CopyButton text={text} className="px-2 py-0.5 text-xs" />
    </div>
  )
}

/* -------------------------------- 8. Record ------------------------------- */

function RecordStep({ data, micLabel }: { data: Onboarding; micLabel?: string | null }) {
  const { project, latestCapture } = data
  const appUrl = project?.targetUrl

  return (
    <WizardFrame
      step="Record"
      title="Record your first capture"
      sub="Do a real task the way you normally would, and talk out loud the whole time, like you're showing a new coworker."
      footer={<ConsoleLink projectId={project?.id} />}
    >
      <div className="space-y-6">
        <Steps>
          <span className="flex flex-wrap items-center gap-2">
            Open the app you want to show, and go to where your task starts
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
            Click the ModCap icon in Chrome's toolbar, name the task you're about to do (for example{' '}
            <strong className="text-fg">Add customer</strong>), then click{' '}
            <strong className="text-fg">Start recording</strong>.
          </span>
          <span>
            Do your task, and <strong className="text-fg">say out loud</strong>:
            <ul className="mt-1.5 list-disc space-y-0.5 pl-5 text-muted">
              <li>what you're doing at each step, and why</li>
              <li>what you like about the system</li>
              <li>what is slow, confusing or hard to use</li>
              <li>ideas that would make it better</li>
            </ul>
          </span>
          <span>
            When you're finished, click <strong className="text-fg">Stop recording</strong> on the
            red bar at the bottom of the page (or in the ModCap icon).
          </span>
        </Steps>

        {latestCapture?.status === 'capturing' ? (
          <Status tone="live">
            Recording · <span className="font-mono">{latestCapture.eventCount}</span> events so far
          </Status>
        ) : (
          <Status tone="waiting">
            Waiting for your first recording…
            {micLabel && <span className="text-muted"> Voice: {micLabel}</span>}
          </Status>
        )}
      </div>
    </WizardFrame>
  )
}

/* ------------------------------ 10. Process ------------------------------- */

function ProcessStep({ data }: { data: Onboarding }) {
  const navigate = useNavigate()
  useEffect(() => localStorage.removeItem(WELCOME_SKIPPED_KEY), [])
  const { ai, project, latestCapture: capture } = data
  if (!capture) return null
  const aiName = clientLabel(ai?.client)?.replace(/ [\d.]+$/, '') ?? 'your AI'
  const processed = capture.status === 'processed'

  return (
    <WizardFrame
      step="Process"
      title={processed ? 'Your AI did the analysis' : 'Now hand it to your AI'}
      sub={
        processed
          ? 'Steps, use cases, business rules and pain points, all tied to the moments in the recording.'
          : `Your capture is on the server. Go back to ${aiName} and ask it to process the capture. Watch this page while it works.`
      }
      footer={<ConsoleLink projectId={project?.id} />}
    >
      <div className="space-y-6">
        <Status tone="ok">
          Captured · <span className="font-mono">{capture.eventCount}</span> events
        </Status>

        {!ai?.lastUsedAt && (
          <div className="space-y-3 rounded-xl border border-line p-4">
            <div className="text-sm font-medium">Connect your AI first</div>
            <AiConnectPanel ai={ai} />
          </div>
        )}

        {!processed ? (
          <>
            <PromptRow text="Process my latest ModFactory capture" />
            {capture.status === 'processing' ? (
              <Status tone="busy">
                {aiName} is processing · <span className="font-mono">{capture.findingCount}</span>{' '}
                findings so far
              </Status>
            ) : (
              <Status tone="waiting">Waiting for {aiName} to pick it up…</Status>
            )}
          </>
        ) : (
          <>
            <Status tone="ok">
              Processed by {capture.processedByModel ?? aiName} ·{' '}
              <span className="font-mono">{capture.findingCount}</span> findings
            </Status>
            <div className="space-y-2">
              <div className="text-sm text-muted">Then keep going. Ask {aiName}:</div>
              <PromptRow text="What were the biggest pain points in that capture?" />
              <PromptRow text="Which API calls were slow?" />
              <PromptRow text="Write a spec for a modern version of this flow" />
            </div>
            <Button className="w-full py-2.5" onClick={() => navigate(`/captures/${capture.id}`)}>
              See what your AI found <ArrowRight className="size-4" />
            </Button>
          </>
        )}
      </div>
    </WizardFrame>
  )
}

function ConsoleLink({ projectId }: { projectId?: string }) {
  return (
    <Link to={projectId ? `/projects/${projectId}/flows` : '/'} className="hover:text-fg">
      Go to the console
    </Link>
  )
}
