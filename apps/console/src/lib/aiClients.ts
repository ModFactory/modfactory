/** How to add ModFactory's MCP server to each AI client. Shared by the wizard and Connect your AI. */
import { DEFAULT_PORT } from '@modfactory/shared'

/**
 * The name AI clients know this server by: `modfactory`, or `modfactory-6640` for an install on
 * another port, so a second install on this machine doesn't replace the first one's entry.
 */
export function mcpServerName(mcpUrl: string): string {
  const { port } = new URL(mcpUrl)
  return !port || Number(port) === DEFAULT_PORT ? 'modfactory' : `modfactory-${port}`
}

/** The environment variable Codex reads the token from: MODFACTORY_TOKEN, MODFACTORY_6640_TOKEN. */
const tokenEnvVar = (url: string) => `${mcpServerName(url).toUpperCase().replace(/-/g, '_')}_TOKEN`

export type AiClient = {
  id: string
  label: string
  file?: string
  note?: string
  /** What to do after adding the config, before asking the AI anything. */
  restart: string
  /**
   * The setup text. With `launch`, clients that can start with a prompt (Claude Code) also
   * start a session and send it, so one paste does everything.
   */
  snippet: (url: string, token: string, launch?: string) => string
  /** The snippet starts the AI and sends `launch` itself. What to tell the user instead of `restart`. */
  launched?: string
}

export const AI_CLIENTS: AiClient[] = [
  {
    id: 'claude-code',
    label: 'Claude Code',
    restart: 'Start a new Claude Code session (run claude), then ask:',
    launched:
      "The last line opens Claude Code and says hello for you. When it asks to use ModFactory's hello tool, choose Yes.",
    note: 'Added for your user, so it works in every project. The token stays in ~/.claude.json, never in a repo.',
    snippet: (url, token, launch) => {
      const name = mcpServerName(url)
      return [
        // Remove any earlier entry first, so re-running after a reset or a new token just works.
        `claude mcp remove -s local ${name} 2>/dev/null`,
        `claude mcp remove -s user ${name} 2>/dev/null`,
        // User scope: local (the default) only applies in the folder where you ran it.
        `claude mcp add -s user -t http ${name} ${url} -H "Authorization: Bearer ${token}"`,
        ...(launch ? [`claude "${launch}"`] : []),
      ].join('\n')
    },
  },
  {
    id: 'json',
    label: 'Claude Desktop / JSON',
    restart: 'Restart Claude Desktop (or your editor), then ask:',
    file: 'mcpServers config (Claude Desktop, Cursor, Windsurf, …)',
    note: 'In Claude Desktop you can also add it under Settings → Connectors as a custom connector with this URL.',
    snippet: (url, token) =>
      JSON.stringify(
        {
          mcpServers: {
            [mcpServerName(url)]: {
              type: 'http',
              url,
              headers: { Authorization: `Bearer ${token}` },
            },
          },
        },
        null,
        2,
      ),
  },
  {
    id: 'codex',
    label: 'Codex',
    restart: 'Start a new Codex session, then ask:',
    file: '~/.codex/config.toml',
    note: `Then export the token variable in your shell. Codex's MCP config keys change between releases, so check them against the current Codex docs.`,
    snippet: (url, token) =>
      `[mcp_servers.${mcpServerName(url)}]\nurl = "${url}"\nbearer_token_env_var = "${tokenEnvVar(url)}"\n\n# export ${tokenEnvVar(url)}=${token}`,
  },
  {
    id: 'vscode',
    label: 'VS Code / Copilot',
    restart:
      'Start the server from mcp.json (the Start button above it), open Copilot Chat in Agent mode, then ask:',
    file: '.vscode/mcp.json',
    note: 'Use Copilot Chat in Agent mode. Keep the token out of git: VS Code supports "inputs" for prompting instead.',
    snippet: (url, token) =>
      JSON.stringify(
        {
          servers: {
            [mcpServerName(url)]: {
              type: 'http',
              url,
              headers: { Authorization: `Bearer ${token}` },
            },
          },
        },
        null,
        2,
      ),
  },
]
