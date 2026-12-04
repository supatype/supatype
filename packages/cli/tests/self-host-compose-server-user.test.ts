import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterEach, describe, expect, it } from "vitest"
import { hostServerUser, renderSelfHostCompose } from "../src/self-host-compose.js"
import type { SupatypeProjectConfig } from "../src/project-config.js"
import { DENO_RELEASE_PIN } from "../src/release-pins.js"

/**
 * The server writes runtime state into the project's .supatype folder: the app MCP switches
 * (mcp-switch.json) and the cache settings (api-config.json). Its image runs as user 1000, and on a
 * Linux host the folder belongs to whoever ran the CLI. On any host user but 1000 every switch
 * answered 500 "permission denied". On Linux the server now runs as the host user, so the files
 * belong to the same person on both sides. Docker Desktop maps ownership itself, so Windows and
 * macOS are left alone, and so is root, which keeps the image's own user.
 */

const config: SupatypeProjectConfig = {
  project: { name: "acme" },
  database: { provider: "docker" },
  server: { mode: "standalone" },
  app: { mode: "none" },
  versions: { engine: "0.4.2", server: "0.1.0", postgres: "17.2", deno: DENO_RELEASE_PIN },
}

const dirs: string[] = []
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

/** The lines of one top-level service block in a rendered compose file. */
function serviceBlock(rendered: string, name: string): string {
  const lines = rendered.split("\n")
  const start = lines.indexOf(`  ${name}:`)
  if (start === -1) throw new Error(`no ${name} service`)
  const end = lines.findIndex((line, i) => i > start && /^ {2}\S/.test(line))
  return lines.slice(start, end === -1 ? undefined : end).join("\n")
}

function render(serverUser?: string): string {
  const cwd = mkdtempSync(join(tmpdir(), "supatype-server-user-"))
  dirs.push(cwd)
  return renderSelfHostCompose(config, cwd, serverUser === undefined ? {} : { serverUser })
}

describe("the server's user in the self-host compose file", () => {
  it("runs the server as the given host user", () => {
    expect(serviceBlock(render("1001:1001"), "server")).toContain('\n    user: "1001:1001"\n')
  })

  it("keeps the image's own user when none is given", () => {
    expect(serviceBlock(render(), "server")).not.toMatch(/^\s+user:/m)
  })
})

describe("hostServerUser", () => {
  it("is the CLI's own user and group on Linux", () => {
    expect(hostServerUser({ platform: "linux", uid: 1001, gid: 121 })).toBe("1001:121")
  })

  it("is nothing on Windows and macOS, where Docker Desktop maps ownership", () => {
    expect(hostServerUser({ platform: "win32", uid: 1001, gid: 121 })).toBeUndefined()
    expect(hostServerUser({ platform: "darwin", uid: 501, gid: 20 })).toBeUndefined()
  })

  it("is nothing for root, so the server never runs as root", () => {
    expect(hostServerUser({ platform: "linux", uid: 0, gid: 0 })).toBeUndefined()
  })
})
