import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { projectConfig } from "./support/project-config.js"

/** The command around the pull: refuses over local changes (N2), writes with --force, needs a Cloud link. */

const state = vi.hoisted(() => ({ cwd: "", mode: "cloud" as string }))

vi.mock("../src/config.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../src/config.js")>()),
  loadConfig: () => projectConfig({ project: { name: "acme" }, provider: "docker", database: { provider: "docker" } }),
}))
vi.mock("../src/link.js", async (importOriginal) => ({ ...(await importOriginal<typeof import("../src/link.js")>()), loadProjectLink: () => ({}) }))
vi.mock("../src/resolve-target.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../src/resolve-target.js")>()),
  resolveTarget: () => ({ mode: state.mode, environment: "production", projectRef: "acme" }),
}))
vi.mock("../src/deployed-ask.js", async (importOriginal) => {
  const { TargetApiError } = await import("../src/target-client.js")
  return {
    ...(await importOriginal<typeof import("../src/deployed-ask.js")>()),
    askProjectOf: () => async (subpath: string) => {
      if (subpath === "/hooks/sources") return { handlers: [{ name: "moderate-post", source: "from cloud\n" }] }
      if (subpath === "/functions") return []
      throw new TargetApiError("not found", 404)
    },
  }
})

const { pullDeployed } = await import("../src/pull-deployed-command.js")

let dir = ""
let said: string[] = []

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "supatype-pull-cmd-"))
  state.mode = "cloud"
  said = []
  for (const method of ["log", "warn", "error"] as const) vi.spyOn(console, method).mockImplementation((...args: unknown[]) => void said.push(args.join(" ")))
  process.exitCode = undefined
})

afterEach(() => {
  process.exitCode = undefined
  vi.restoreAllMocks()
  rmSync(dir, { recursive: true, force: true })
})

const handler = (): string => join(dir, "hooks", "moderate-post", "index.ts")

describe("supatype pull --deployed", () => {
  it("writes what Cloud holds", async () => {
    await pullDeployed(dir, { force: false })
    expect(readFileSync(handler(), "utf8")).toBe("from cloud\n")
  })

  it("refuses over a file that differs, writes nothing, and says --force", async () => {
    mkdirSync(join(dir, "hooks", "moderate-post"), { recursive: true })
    writeFileSync(handler(), "local\n")
    await pullDeployed(dir, { force: false })
    expect(process.exitCode).toBe(1)
    expect(readFileSync(handler(), "utf8")).toBe("local\n")
    expect(said.join("\n")).toContain("--force")
  })

  it("overwrites with --force", async () => {
    mkdirSync(join(dir, "hooks", "moderate-post"), { recursive: true })
    writeFileSync(handler(), "local\n")
    await pullDeployed(dir, { force: true })
    expect(readFileSync(handler(), "utf8")).toBe("from cloud\n")
    expect(existsSync(handler())).toBe(true)
  })
})
