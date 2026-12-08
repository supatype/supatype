import { Command } from "commander"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { CliInstallMethod } from "../src/cli-install-method.js"

/**
 * What `self-update` tells someone to run. When a standalone update failed it offered
 * `brew upgrade supatype`, which upgrades nothing on a machine where Homebrew never installed
 * supatype and, without `brew update`, cannot see a release newer than the local tap clone.
 */

const said = vi.hoisted(() => ({ lines: [] as string[] }))
const world = vi.hoisted(() => ({ method: "standalone" as CliInstallMethod }))

vi.mock("../src/cli-install-method.js", () => ({
  detectCliInstallMethod: () => world.method,
  runningBinaryPath: () => "/home/user/.supatype/bin/supatype",
}))

vi.mock("../src/cli-standalone.js", () => ({
  fetchStandaloneCliLatestVersion: vi.fn(async () => {
    throw new Error("releases.supatype.com unreachable")
  }),
  downloadStandaloneCli: vi.fn(),
}))

vi.mock("../src/ui/messages.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../src/ui/messages.js")>()),
  info: (message: string) => said.lines.push(message),
  error: (message: string) => said.lines.push(message),
  plain: (message = "") => said.lines.push(message),
}))

const { registerSelfUpdate } = await import("../src/commands/self-update.js")

class Exited extends Error {}

async function runSelfUpdate(): Promise<string> {
  const program = new Command()
  program.exitOverride()
  registerSelfUpdate(program)
  try {
    await program.parseAsync(["node", "supatype", "self-update"])
  } catch (err) {
    if (!(err instanceof Exited)) throw err
  }
  return said.lines.join("\n")
}

describe("self-update advice", () => {
  beforeEach(() => {
    said.lines.length = 0
    vi.spyOn(process, "exit").mockImplementation(() => {
      throw new Exited()
    })
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it("offers a Homebrew install from the tap when a standalone update fails", async () => {
    world.method = "standalone"
    const out = await runSelfUpdate()
    expect(out).toContain("Standalone CLI self-update failed")
    expect(out).toContain("brew install supatype/tap/supatype")
    expect(out).not.toContain("brew upgrade supatype")
  })

  it("tells a Homebrew install to update the tap before upgrading", async () => {
    world.method = "homebrew"
    expect(await runSelfUpdate()).toContain("brew update && brew upgrade supatype")
  })
})
