import { describe, expect, it } from "vitest"
import { renderSelfHostCompose } from "../src/self-host-compose.js"
import type { SupatypeProjectConfig } from "../src/project-config.js"
import { composeServiceBlocks } from "./support/compose-services.js"

/**
 * The project MCP service is generated into every stack, from the server's own image, and the
 * server is told to run the OAuth server MCP clients sign in through.
 */

const config: SupatypeProjectConfig = {
  project: { name: "acme" },
  database: { provider: "docker" },
  server: { mode: "dev" },
  app: { mode: "none" },
}

function blocks(): Map<string, string> {
  const found = composeServiceBlocks(renderSelfHostCompose(config, process.cwd(), {}))
  return new Map([...found].map(([name, lines]) => [name, lines.join("\n")]))
}

describe("compose mcp service", () => {
  const all = blocks()
  const mcp = all.get("mcp") ?? ""
  const server = all.get("server") ?? ""

  it("is generated", () => {
    expect(mcp).not.toBe("")
  })

  it("runs the server's image and tag, with the supatype-mcp binary", () => {
    const image = (block: string): string => /^ {4}image: (.+)$/m.exec(block)?.[1] ?? ""
    expect(image(mcp)).not.toBe("")
    expect(image(mcp)).toBe(image(server))
    expect(mcp).toContain('entrypoint: ["supatype-mcp"]')
  })

  it("gets the settings the service requires", () => {
    expect(mcp).toContain('SUPATYPE_MCP_PROJECT_REF: "acme"')
    expect(mcp).toContain("SUPATYPE_MCP_GATEWAY_URL: http://server:9999")
    expect(mcp).toContain('SUPATYPE_MCP_LISTEN: ":8090"')
    expect(mcp).toMatch(/SUPATYPE_MCP_PUBLIC_URL: \$\{API_EXTERNAL_URL:-.+\}$/m)
    expect(mcp).not.toMatch(/SUPATYPE_MCP_PUBLIC_URL: .*\/mcp$/m)
    expect(mcp).not.toContain("SUPATYPE_MCP_RESOURCE_URL")
  })

  it("holds no project secret and no database: the server checks every token", () => {
    for (const name of ["JWT_SECRET", "DATABASE_URL", "SITE_URL", "MANIFEST_PATH", "SERVICE_ROLE"]) {
      expect(mcp).not.toContain(name)
    }
    expect(mcp).not.toContain("volumes:")
  })

  // Decision-MCP-Token-Passthrough-2026-11-28: the server admits an MCP token only on a call the MCP
  // proved with this key, so the MCP and the server read the same generated value from .env.
  it("proves its calls to the server with the MCP gateway key the server holds too", () => {
    const required = "SUPATYPE_MCP_GATEWAY_KEY: ${SUPATYPE_MCP_GATEWAY_KEY:?SUPATYPE_MCP_GATEWAY_KEY is missing from .env}"
    expect(mcp).toContain(required)
    expect(server).toContain(required)
  })

  it("has PostgREST accept only the server's user audience, so an MCP token is refused on the data API", () => {
    const postgrest = all.get("postgrest") ?? ""
    expect(postgrest).toContain("PGRST_JWT_AUD: authenticated")
    expect(server).toContain("SUPATYPE_JWT_AUD: authenticated")
  })

  it("starts after the server and waits for nothing else", () => {
    expect(mcp).toMatch(/depends_on:\n {6}server:\n {8}condition: service_started/)
    expect(mcp).not.toMatch(/^ {6}db:$/m)
  })

  it("is not published to the host: only Kong reaches it", () => {
    expect(mcp).not.toContain("ports:")
  })

  it("has the server run the OAuth server for the MCP resource, with self-registering clients", () => {
    expect(server).toContain('SUPATYPE_OAUTH_SERVER_ENABLED: "true"')
    expect(server).toContain('SUPATYPE_OAUTH_SERVER_ALLOW_DYNAMIC_REGISTRATION: "true"')
    expect(server).toMatch(/SUPATYPE_OAUTH_SERVER_ALLOWED_RESOURCES: \$\{API_EXTERNAL_URL:-.+\}\/mcp,\$\{API_EXTERNAL_URL:-.+\}\/mcp\/v1$/m)
    expect(server).toContain("SUPATYPE_OAUTH_SERVER_AUTHORIZATION_PATH:")
  })
})
