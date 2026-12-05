import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { KeyRound, Trash2 } from 'lucide-react'
import { useState } from 'react'
import {
  Button,
  Card,
  CardHeader,
  CodeBlock,
  CopyButton,
  cx,
  Empty,
  ErrorText,
  Input,
  PageHeader,
  Spinner,
} from '../components/ui.tsx'
import { api, type Token } from '../lib/api.ts'
import { timeAgo } from '../lib/format.ts'
import { useSession } from '../lib/session.ts'

const PLACEHOLDER = '<your-token>'

type Client = {
  id: string
  label: string
  file?: string
  note?: string
  snippet: (url: string, token: string) => string
}

const CLIENTS: Client[] = [
  {
    id: 'claude-code',
    label: 'Claude Code',
    note: 'Run in your terminal. Add --scope project to share the server (not the token) with your repo.',
    snippet: (url, token) =>
      `claude mcp add --transport http modfactory ${url} \\\n  --header "Authorization: Bearer ${token}"`,
  },
  {
    id: 'json',
    label: 'Claude Desktop / JSON',
    file: 'mcpServers config (Claude Desktop, Cursor, Windsurf, …)',
    note: 'In Claude Desktop you can also add it under Settings → Connectors as a custom connector with this URL.',
    snippet: (url, token) =>
      JSON.stringify(
        {
          mcpServers: {
            modfactory: { type: 'http', url, headers: { Authorization: `Bearer ${token}` } },
          },
        },
        null,
        2,
      ),
  },
  {
    id: 'codex',
    label: 'Codex',
    file: '~/.codex/config.toml',
    note: `Then export MODFACTORY_TOKEN in your shell. Codex's MCP config keys change between releases, so check them against the current Codex docs.`,
    snippet: (url, token) =>
      `[mcp_servers.modfactory]\nurl = "${url}"\nbearer_token_env_var = "MODFACTORY_TOKEN"\n\n# export MODFACTORY_TOKEN=${token}`,
  },
  {
    id: 'vscode',
    label: 'VS Code / Copilot',
    file: '.vscode/mcp.json',
    note: 'Use Copilot Chat in Agent mode. Keep the token out of git: VS Code supports "inputs" for prompting instead.',
    snippet: (url, token) =>
      JSON.stringify(
        {
          servers: {
            modfactory: { type: 'http', url, headers: { Authorization: `Bearer ${token}` } },
          },
        },
        null,
        2,
      ),
  },
]

export function ConnectAi() {
  const { info } = useSession()
  const mcpUrl = info?.mcpUrl ?? `${location.origin}/mcp`
  const [fresh, setFresh] = useState<string | null>(null)
  const [client, setClient] = useState(CLIENTS[0]?.id)
  const active = CLIENTS.find((c) => c.id === client) ?? CLIENTS[0]
  const token = fresh ?? PLACEHOLDER

  return (
    <>
      <PageHeader
        title="Connect your AI"
        sub="Point Claude, Codex or Copilot at ModFactory's MCP server."
      />

      <Card className="mb-6 p-5 text-sm leading-relaxed text-muted">
        ModFactory is the hub, and your team's AIs are the spokes. Your AI connects <em>in</em> to
        ModFactory over MCP, reads the raw captures, does the analysis with{' '}
        <span className="text-fg">your model and your tokens</span>, and writes structured findings
        back. ModFactory never stores an AI API key or calls a model, so there's nothing new for IT
        to approve. Each token identifies you, so everything your AI writes is credited to you.
      </Card>

      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_340px]">
        <div className="space-y-6">
          <Card>
            <CardHeader title="1. Server address" />
            <div className="flex items-center gap-2 p-4">
              <code className="flex-1 truncate rounded-lg border border-line bg-bg px-3 py-2 font-mono text-sm">
                {mcpUrl}
              </code>
              <CopyButton text={mcpUrl} />
            </div>
          </Card>

          <NewToken onCreated={setFresh} fresh={fresh} />

          <Card>
            <CardHeader title="3. Add it to your AI client" />
            <div className="flex gap-1 border-b border-line px-3 pt-2">
              {CLIENTS.map((c) => (
                <button
                  key={c.id}
                  onClick={() => setClient(c.id)}
                  className={cx(
                    '-mb-px border-b-2 px-3 py-2 text-sm',
                    c.id === client
                      ? 'border-accent text-fg'
                      : 'border-transparent text-muted hover:text-fg',
                  )}
                >
                  {c.label}
                </button>
              ))}
            </div>
            {active && (
              <div className="space-y-3 p-4">
                {active.file && <div className="font-mono text-xs text-muted">{active.file}</div>}
                <CodeBlock code={active.snippet(mcpUrl, token)} />
                {active.note && <p className="text-xs text-muted">{active.note}</p>}
                {!fresh && (
                  <p className="text-xs text-amber-300/80">Create a token above to fill it in.</p>
                )}
              </div>
            )}
          </Card>

          <Card className="p-5 text-sm">
            <div className="mb-2 font-medium">4. Try it</div>
            <p className="text-muted">
              In your AI client, ask <span className="font-mono text-fg">show flows</span>, then{' '}
              <span className="font-mono text-fg">process the latest flow</span>.
            </p>
          </Card>
        </div>

        <Tokens />
      </div>
    </>
  )
}

function NewToken({ fresh, onCreated }: { fresh: string | null; onCreated: (t: string) => void }) {
  const qc = useQueryClient()
  const [name, setName] = useState('')
  const create = useMutation({
    mutationFn: () => api.post<{ token: string }>('/tokens', { name }),
    onSuccess: (r) => {
      onCreated(r.token)
      setName('')
      qc.invalidateQueries({ queryKey: ['tokens'] })
    },
  })
  return (
    <Card>
      <CardHeader title="2. Create a token" />
      <div className="space-y-3 p-4">
        <form
          className="flex gap-2"
          onSubmit={(e) => {
            e.preventDefault()
            create.mutate()
          }}
        >
          <Input
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="Claude Code on my laptop"
            required
          />
          <Button type="submit" loading={create.isPending}>
            <KeyRound className="size-3.5" /> Create
          </Button>
        </form>
        <ErrorText error={create.error} />
        {fresh && (
          <div className="space-y-2 rounded-lg border border-emerald-500/30 bg-emerald-500/5 p-3">
            <div className="text-xs text-emerald-300">Copy it now. You won't see it again.</div>
            <div className="flex items-center gap-2">
              <code className="flex-1 truncate font-mono text-xs">{fresh}</code>
              <CopyButton text={fresh} />
            </div>
          </div>
        )}
      </div>
    </Card>
  )
}

function Tokens() {
  const qc = useQueryClient()
  const q = useQuery({
    queryKey: ['tokens'],
    queryFn: () => api.get<{ tokens: Token[] }>('/tokens').then((r) => r.tokens),
  })
  const revoke = useMutation({
    mutationFn: (id: string) => api.del(`/tokens/${id}`),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['tokens'] }),
  })
  const live = q.data?.filter((t) => !t.revokedAt) ?? []

  return (
    <Card className="self-start">
      <CardHeader title="Your tokens" />
      {q.isPending ? (
        <Spinner />
      ) : live.length === 0 ? (
        <Empty icon={<KeyRound className="size-6" />} title="No tokens yet" />
      ) : (
        <ul className="divide-y divide-line">
          {live.map((t) => (
            <li key={t.id} className="flex items-center gap-2 px-4 py-3">
              <div className="min-w-0 flex-1">
                <div className="truncate text-sm">{t.name}</div>
                <div className="text-xs text-muted">
                  {t.lastUsedAt ? `Used ${timeAgo(t.lastUsedAt)}` : 'Never used'} · created{' '}
                  {timeAgo(t.createdAt)}
                </div>
              </div>
              <Button
                variant="danger"
                title="Revoke"
                onClick={() =>
                  confirm(`Revoke "${t.name}"? AI clients using it stop working.`) &&
                  revoke.mutate(t.id)
                }
              >
                <Trash2 className="size-3.5" />
              </Button>
            </li>
          ))}
        </ul>
      )}
    </Card>
  )
}
