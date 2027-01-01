import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { projectConfig } from "./support/project-config.js"

/**
 * `deploy --local` and `reset` apply the schema, then bring the project's own stack up to date. On a
 * machine with no Docker (every macOS CI runner) asking about that stack threw, so the command
 * failed after the database had already changed.
 */
const asked = vi.hoisted(() => [] as string[])
vi.mock("node:child_process", async (importOriginal) => ({
  ...(await importOriginal<typeof import("node:child_process")>()),
  spawnSync: (file: string) => {
    asked.push(file)
    const error = Object.assign(new Error("spawnSync docker ENOENT"), { code: "ENOENT" })
    return { status: null, stdout: "", stderr: "", error }
  },
}))

const { finishDirectApply } = await import("../src/hooks-worker-reload.js")
const { isReloadPending } = await import("../src/feature-handlers.js")

const config = projectConfig({ project: { name: "acme" }, provider: "docker", database: { provider: "docker" } })
const AST = {
  astVersion: 2,
  models: [
    {
      name: "Note",
      fields: {},
      options: {},
      annotations: { db: { tableName: "note" } },
      hooks: { beforeInsert: "check-title" },
    },
  ],
}
const OWN = "postgresql://supatype_admin:pw@127.0.0.1:54880/demo"

let cwd = ""
let printed = ""
beforeEach(() => {
  cwd = mkdtempSync(join(tmpdir(), "supatype-no-docker-"))
  mkdirSync(join(cwd, "hooks", "check-title"), { recursive: true })
  writeFileSync(join(cwd, "hooks", "check-title", "index.ts"), "export default () => new Response('ok')\n")
  writeFileSync(join(cwd, ".env"), "SUPATYPE_DEV_DB_PORT=54880\nPOSTGRES_DB=demo\n")
  asked.length = 0
  printed = ""
  const keep = (chunk: unknown): boolean => {
    printed += String(chunk)
    return true
  }
  vi.spyOn(process.stdout, "write").mockImplementation(keep)
  vi.spyOn(process.stderr, "write").mockImplementation(keep)
  vi.spyOn(console, "log").mockImplementation(keep)
  vi.spyOn(console, "warn").mockImplementation(keep)
  vi.spyOn(console, "error").mockImplementation(keep)
})
afterEach(() => {
  vi.restoreAllMocks()
  rmSync(cwd, { recursive: true, force: true })
})

describe("applying a schema directly on a machine without Docker", () => {
  it("never asks Docker about a database elsewhere", async () => {
    await finishDirectApply(cwd, config, AST, "postgresql://u:p@db.example.com:5432/demo")
    expect(asked).toEqual([])
    expect(existsSync(join(cwd, "hooks", "_supatype", "hooks.ts"))).toBe(true)
    expect(isReloadPending(cwd)).toBe(false)
  })

  it("writes the handler files for the local database, says what was left, and remembers it", async () => {
    await finishDirectApply(cwd, config, AST, OWN)
    expect(existsSync(join(cwd, "hooks", "_supatype", "hooks.ts"))).toBe(true)
    expect(printed).toContain("docker was not found")
    expect(isReloadPending(cwd)).toBe(true)
  })
})
