import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterEach, describe, expect, it } from "vitest"
import { ensureMcpGatewayKey, MCP_GATEWAY_KEY_ENV } from "../src/local-secrets.js"

/**
 * The key the project MCP proves its calls to the server with (Decision-MCP-Token-Passthrough-2026-11-28).
 * Compose hands the same .env value to both, so it is generated once and never changed after: a new
 * value on every run would recreate the server and the MCP each time.
 */
describe("ensureMcpGatewayKey", () => {
  const dirs: string[] = []
  afterEach(() => {
    for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true })
  })

  it("generates one into .env, and keeps it on every later call", () => {
    const dir = mkdtempSync(join(tmpdir(), "mcp-key-"))
    dirs.push(dir)
    writeFileSync(join(dir, ".env"), "JWT_SECRET=abc\n")
    ensureMcpGatewayKey(dir)
    const read = (): string => readFileSync(join(dir, ".env"), "utf8")
    const first = new RegExp(`^${MCP_GATEWAY_KEY_ENV}=(.+)$`, "m").exec(read())?.[1]
    expect(first).toMatch(/^[A-Za-z0-9_-]{43}$/)
    ensureMcpGatewayKey(dir)
    expect(read()).toContain(`${MCP_GATEWAY_KEY_ENV}=${first}`)
    expect(read().match(new RegExp(`${MCP_GATEWAY_KEY_ENV}=`, "g"))).toHaveLength(1)
  })

  it("leaves a key the project already set", () => {
    const dir = mkdtempSync(join(tmpdir(), "mcp-key-"))
    dirs.push(dir)
    writeFileSync(join(dir, ".env"), `${MCP_GATEWAY_KEY_ENV}=chosen-by-the-operator\n`)
    ensureMcpGatewayKey(dir)
    expect(readFileSync(join(dir, ".env"), "utf8")).toBe(`${MCP_GATEWAY_KEY_ENV}=chosen-by-the-operator\n`)
  })
})
