import { describe, expect, it } from "vitest"
import { buildKongDeclarative } from "../src/kong-config.js"

/**
 * The project MCP service is its own container (`mcp:8090`), so Kong has to send `/mcp` and the
 * protected-resource documents there and not to the server or to the app catch-all at `/`.
 */

const MCP_URL = "http://mcp:8090"

/** One service's block of a rendered kong.yml: from its `- name:` line to the next service. */
function serviceBlock(yml: string, url: string): string {
  const lines = yml.split("\n")
  const start = lines.findIndex((line) => line === `    url: ${url}`)
  if (start === -1) return ""
  const next = lines.slice(start + 1).findIndex((line) => /^ {2}- name: /.test(line))
  return lines.slice(start - 1, next === -1 ? lines.length : start + 1 + next).join("\n")
}

describe("kong routes for the MCP service", () => {
  const yml = buildKongDeclarative({ unifiedGateway: true })
  const block = serviceBlock(yml, MCP_URL)

  it("sends the MCP endpoint and both protected-resource documents to the mcp container", () => {
    expect(block).toContain("          - ~/mcp$\n")
    expect(block).not.toContain("          - /mcp\n")
    expect(block).toContain("          - /.well-known/oauth-protected-resource/mcp\n")
    expect(block).toContain("          - ~/\\.well-known/oauth-protected-resource$\n")
  })

  it("keeps the path as the client sent it", () => {
    expect(block).toContain("strip_path: false")
  })

  it("clears the forwarding headers a client could have sent, and adds no secret", () => {
    expect(block).toContain('kong.service.request.clear_header("St-Forwarded-For")')
    expect(block).toContain('kong.service.request.clear_header("St-Forwarding-Secret")')
    expect(block).not.toContain("set_header")
  })

  it("is declared before the app catch-all so the longer prefix is not shadowed in the file", () => {
    expect(yml.indexOf(MCP_URL)).toBeGreaterThan(-1)
    expect(yml.indexOf(MCP_URL)).toBeLessThan(yml.indexOf("name: app-root"))
  })
})

describe("kong routes for the app MCP at /mcp/v1", () => {
  const yml = buildKongDeclarative({ unifiedGateway: true })
  const block = serviceBlock(yml, MCP_URL)

  it("sends the app endpoint and its protected-resource document to the mcp container", () => {
    expect(block).toContain("          - ~/mcp/v1$\n")
    expect(block).toContain("          - /.well-known/oauth-protected-resource/mcp/v1\n")
  })

  it("lists the app endpoint before the Studio one, and keeps both anchored", () => {
    expect(block.indexOf("~/mcp/v1$")).toBeGreaterThan(-1)
    expect(block.indexOf("~/mcp/v1$")).toBeLessThan(block.indexOf("~/mcp$"))
  })

  it("keeps the client Host, since the service builds the resource origin from it", () => {
    expect(block).toContain("preserve_host: true")
  })

  it("keeps the Host rewrite for every other route", () => {
    expect(yml.match(/preserve_host: true/g)).toHaveLength(1)
  })

  it("sends the default consent page to the auth server like any other /auth/v1 path", () => {
    const auth = yml.slice(yml.indexOf("  - name: supatype-server-auth\n"), yml.indexOf("  - name: supatype-server-admin\n"))
    expect(auth).toContain("          - /auth/v1/\n")
    expect(auth).toContain("strip_path: false")
    expect(block).not.toContain("/auth/v1")
  })
})
