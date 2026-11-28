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
