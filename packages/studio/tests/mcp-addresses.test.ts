import { describe, expect, it } from "vitest"
import { mcpAddresses, mcpSnippets } from "../src/lib/mcp-addresses.js"

describe("where the two MCP servers answer", () => {
  it("puts the Studio MCP at /mcp and the app MCP at /mcp/v1", () => {
    const a = mcpAddresses("https://api.example.com")
    expect(a.studio).toBe("https://api.example.com/mcp")
    expect(a.app).toBe("https://api.example.com/mcp/v1")
  })

  it("derives the discovery document and the default approval page from the API URL", () => {
    const a = mcpAddresses("https://api.example.com")
    expect(a.appMetadata).toBe("https://api.example.com/.well-known/oauth-protected-resource/mcp/v1")
    expect(a.appConsentDefault).toBe("https://api.example.com/auth/v1/oauth/consent")
  })

  it("ignores trailing slashes on the API URL", () => {
    expect(mcpAddresses("https://api.example.com//").app).toBe("https://api.example.com/mcp/v1")
  })
})

describe("the snippets that add a server to an agent", () => {
  const snippets = mcpSnippets("myapp", "https://api.example.com/mcp/v1")

  it("covers Claude Code, Cursor and Claude Desktop", () => {
    expect(snippets.map((s) => s.agent)).toEqual(["Claude Code", "Cursor", "Claude Desktop"])
  })

  it("adds the server to Claude Code over http", () => {
    expect(snippets[0]?.code).toBe("claude mcp add --transport http myapp https://api.example.com/mcp/v1")
  })

  it("writes Cursor's config as valid JSON naming the url", () => {
    const parsed: unknown = JSON.parse(snippets[1]?.code ?? "")
    expect(parsed).toEqual({ mcpServers: { myapp: { url: "https://api.example.com/mcp/v1" } } })
  })

  it("writes Claude Desktop's config as valid JSON that reaches the url through mcp-remote", () => {
    const parsed: unknown = JSON.parse(snippets[2]?.code ?? "")
    expect(parsed).toEqual({ mcpServers: { myapp: { command: "npx", args: ["-y", "mcp-remote", "https://api.example.com/mcp/v1"] } } })
  })
})
