/**
 * Where a project's two MCP servers answer, and what an agent is told to add. The Studio MCP is for
 * the project's team, at `/mcp`; the app MCP is for the app's own users, at `/mcp/v1`. A token for
 * one is refused by the other, so a snippet for one must never carry the other's address.
 */

/** The default approval page an app MCP sign-in lands on, served by the auth server. */
export const DEFAULT_CONSENT_PATH = "/auth/v1/oauth/consent"

/** The addresses of both servers on an API URL. */
export interface McpAddresses {
  studio: string
  app: string
  appMetadata: string
  appConsentDefault: string
}

export function mcpAddresses(apiUrl: string): McpAddresses {
  const base = apiUrl.replace(/\/+$/, "")
  return {
    studio: `${base}/mcp`,
    app: `${base}/mcp/v1`,
    appMetadata: `${base}/.well-known/oauth-protected-resource/mcp/v1`,
    appConsentDefault: `${base}${DEFAULT_CONSENT_PATH}`,
  }
}

/** The agents a developer pastes an address into. */
export interface McpSnippet {
  agent: string
  filename: string
  code: string
}

const jsonConfig = (value: unknown): string => JSON.stringify(value, null, 2)

/** Claude Code, Cursor and Claude Desktop, each adding the server named `name` at `url`. */
export function mcpSnippets(name: string, url: string): McpSnippet[] {
  return [
    { agent: "Claude Code", filename: "terminal", code: `claude mcp add --transport http ${name} ${url}` },
    { agent: "Cursor", filename: ".cursor/mcp.json", code: jsonConfig({ mcpServers: { [name]: { url } } }) },
    {
      agent: "Claude Desktop",
      filename: "claude_desktop_config.json",
      code: jsonConfig({ mcpServers: { [name]: { command: "npx", args: ["-y", "mcp-remote", url] } } }),
    },
  ]
}
