import { describe, expect, it } from "vitest"
import { renderSelfHostCompose } from "../src/self-host-compose.js"
import type { SupatypeProjectConfig } from "../src/project-config.js"
import { composeServiceBlocks } from "./support/compose-services.js"

/**
 * The auth server is told which resources it may issue tokens for (the Studio MCP and the app MCP),
 * where each resource's approval page is, and which resources refuse self-registered clients.
 */

function serverBlock(config: SupatypeProjectConfig): string {
  const found = composeServiceBlocks(renderSelfHostCompose(config, process.cwd(), {}))
  return (found.get("server") ?? []).join("\n")
}

/** The project API URL as the compose file writes it: a reference with its own fallback. */
const API = envValue(serverBlock(base()), "SUPATYPE_API_EXTERNAL_URL") ?? ""

function base(mcp?: SupatypeProjectConfig["mcp"]): SupatypeProjectConfig {
  return {
    project: { name: "acme" },
    database: { provider: "docker" },
    server: { mode: "dev" },
    app: { mode: "none" },
    ...(mcp !== undefined && { mcp }),
  }
}

function envValue(block: string, key: string): string | undefined {
  const line = new RegExp(`^ {6}${key}: (.*)$`, "m").exec(block)?.[1]
  if (line === undefined) return undefined
  if (!line.startsWith('"')) return line
  const unquoted: unknown = JSON.parse(line)
  return typeof unquoted === "string" ? unquoted : line
}

describe("compose oauth server env for the MCP resources", () => {
  it("allows both the Studio and the app resource", () => {
    const value = envValue(serverBlock(base()), "SUPATYPE_OAUTH_SERVER_ALLOWED_RESOURCES")
    expect(value).toBe(`${API}/mcp,${API}/mcp/v1`)
  })

  it("sends the app resource to the default consent page and keeps Studio's page for /mcp", () => {
    const value = envValue(serverBlock(base()), "SUPATYPE_OAUTH_SERVER_AUTHORIZATION_PAGES")
    expect(value).toBe(`${API}/mcp=${API}/studio/oauth/consent,${API}/mcp/v1=${API}/auth/v1/oauth/consent`)
  })

  it("sends the app resource to mcp.app.consentUrl when it is set, on another origin if need be", () => {
    const value = envValue(
      serverBlock(base({ app: { enabled: true, consentUrl: "https://app.acme.com/oauth/consent" } })),
      "SUPATYPE_OAUTH_SERVER_AUTHORIZATION_PAGES",
    )
    expect(value).toBe(`${API}/mcp=${API}/studio/oauth/consent,${API}/mcp/v1=https://app.acme.com/oauth/consent`)
  })

  it("keeps a comma or a dollar in the consent URL from splitting the pair list or being interpolated", () => {
    const value = envValue(
      serverBlock(base({ app: { enabled: true, consentUrl: "https://app.acme.com/c?a=1,2&b=$HOME" } })),
      "SUPATYPE_OAUTH_SERVER_AUTHORIZATION_PAGES",
    )
    expect(value?.split(",")).toHaveLength(2)
    expect(serverBlock(base({ app: { enabled: true, consentUrl: "https://app.acme.com/c?b=$HOME" } }))).toContain(
      "https://app.acme.com/c?b=$$HOME",
    )
  })

  it("has no dynamic-registration exclusions by default", () => {
    expect(envValue(serverBlock(base()), "SUPATYPE_OAUTH_SERVER_DYNAMIC_REGISTRATION_RESOURCES")).toBeUndefined()
    expect(
      envValue(
        serverBlock(base({ app: { enabled: true, dynamicRegistration: true } })),
        "SUPATYPE_OAUTH_SERVER_DYNAMIC_REGISTRATION_RESOURCES",
      ),
    ).toBeUndefined()
  })

  it("refuses dynamic registration for the app resource only when mcp.app.dynamicRegistration is false", () => {
    const value = envValue(
      serverBlock(base({ app: { enabled: true, dynamicRegistration: false } })),
      "SUPATYPE_OAUTH_SERVER_DYNAMIC_REGISTRATION_RESOURCES",
    )
    expect(value).toBe(`${API}/mcp/v1`)
  })
})
