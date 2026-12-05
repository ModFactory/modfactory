/** How to add ModFactory's MCP server to each AI client. Shared by the wizard and Connect your AI. */

export type AiClient = {
  id: string
  label: string
  file?: string
  note?: string
  /** What to do after adding the config, before asking the AI anything. */
  restart: string
  snippet: (url: string, token: string) => string
}

export const AI_CLIENTS: AiClient[] = [
  {
    id: 'claude-code',
    label: 'Claude Code',
    restart: 'Start a new Claude Code session (run claude), then ask:',
    note: 'Run in your terminal. Add --scope project to share the server (not the token) with your repo.',
    snippet: (url, token) =>
      // Remove first, so re-running after a reset or a new token just works.
      `claude mcp remove modfactory 2>/dev/null\nclaude mcp add --transport http modfactory ${url} \\\n  --header "Authorization: Bearer ${token}"`,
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
    restart: 'Start a new Codex session, then ask:',
    file: '~/.codex/config.toml',
    note: `Then export MODFACTORY_TOKEN in your shell. Codex's MCP config keys change between releases, so check them against the current Codex docs.`,
    snippet: (url, token) =>
      `[mcp_servers.modfactory]\nurl = "${url}"\nbearer_token_env_var = "MODFACTORY_TOKEN"\n\n# export MODFACTORY_TOKEN=${token}`,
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
            modfactory: { type: 'http', url, headers: { Authorization: `Bearer ${token}` } },
          },
        },
        null,
        2,
      ),
  },
]
