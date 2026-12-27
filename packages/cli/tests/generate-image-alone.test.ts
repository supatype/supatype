import type { ExecFileOptions } from "node:child_process"
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { FakeRun } from "./support/fake-exec-file.js"
import { projectConfig } from "./support/project-config.js"

/**
 * `supatype generate` needs no database, so in the engine image it runs `docker run` and nothing
 * of the stack: no compose file under `.supatype/self-host`, no compose project name, and no `.env`
 * handed to docker. It used to render the stack files first, and CI, which names its engine image
 * in SUPATYPE_ENGINE_IMAGE, could not check a project whose stack it started from the same folder.
 */
const runs: Array<readonly string[]> = []
const execFile = vi.fn<(cmd: string, args: readonly string[], opts: ExecFileOptions) => FakeRun>()
vi.mock("node:child_process", async (importOriginal) => {
  const real = await importOriginal<typeof import("node:child_process")>()
  const { fakeExecFile } = await import("./support/fake-exec-file.js")
  return { ...real, execFile: fakeExecFile((cmd, args, opts) => execFile(cmd, args, opts), () => new real.ChildProcess()) }
})
const host = vi.hoisted(() => ({ fetchFails: false }))
vi.mock("../src/ensure-binary.js", async (importOriginal) => {
  const real = await importOriginal<typeof import("../src/ensure-binary.js")>()
  return {
    ...real,
    ensureBinary: async () => {
      if (host.fetchFails) throw new real.BinaryUnavailable("fetch failed: releases.supatype.com unreachable")
      return "supatype-engine"
    },
  }
})
vi.mock("../src/config.js", () => ({
  hasProjectConfig: () => true,
  loadConfig: () => projectConfig({ provider: "docker", database: { provider: "docker" } }),
  loadSchemaAst: () => ({ models: [] }),
}))

const { regenerateTypes } = await import("../src/commands/generate.js")

let cwd = ""

beforeEach(() => {
  cwd = mkdtempSync(join(tmpdir(), "supatype-generate-image-"))
  runs.length = 0
  host.fetchFails = false
  execFile.mockReset()
  execFile.mockImplementation((_cmd, args) => {
    runs.push(args)
    return { status: 0, stdout: JSON.stringify({ code: "// generated", models: [] }), stderr: "" }
  })
  vi.stubEnv("SUPATYPE_ENGINE_IMAGE", "")
})

afterEach(() => {
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
  rmSync(cwd, { recursive: true, force: true })
})

/** Every run was the image alone, and nothing of a stack was written. */
function expectImageAlone(image: string): void {
  expect(existsSync(join(cwd, ".supatype", "self-host"))).toBe(false)
  expect(runs.length).toBeGreaterThan(0)
  for (const args of runs) {
    expect(args[0]).toBe("run")
    expect(args).toContain(image)
    expect(args).not.toContain("--env-file")
    expect(args).not.toContain("DATABASE_URL")
  }
}

describe("supatype generate in the engine image", () => {
  it("runs a named image alone, writing no stack files", async () => {
    writeFileSync(join(cwd, ".env"), "SUPATYPE_ENGINE_IMAGE=me/engine:dev\n")
    await regenerateTypes(cwd)
    expectImageAlone("me/engine:dev")
  })

  it("runs the image alone when the host engine cannot be fetched, writing no stack files", async () => {
    host.fetchFails = true
    vi.spyOn(console, "warn").mockImplementation(() => {})
    await regenerateTypes(cwd)
    const { RELEASE_IMAGES } = await import("../src/release-images.js")
    expectImageAlone(RELEASE_IMAGES.engine)
  })
})
