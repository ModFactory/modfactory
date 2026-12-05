/** How to add ModFactory's MCP server to each AI client. Shared by the wizard and Connect your AI. */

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
    snippet: (url, token, launch) =>
      [
        // Remove any earlier entry first, so re-running after a reset or a new token just works.
        'claude mcp remove --scope local modfactory 2>/dev/null; claude mcp remove --scope user modfactory 2>/dev/null',
        // User scope: local (the default) only applies in the folder where you ran it.
        `claude mcp add --scope user --transport http modfactory ${url} \\\n  --header "Authorization: Bearer ${token}"`,
        ...(launch ? [`claude "${launch}"`] : []),
      ].join('\n'),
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
