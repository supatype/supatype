/**
 * Subprocess tests: spawn the compiled CLI binary and verify commands are
 * registered. Requires `pnpm build` to have run first (turbo handles this).
 */
import { describe, it, expect } from "vitest"
import { spawnSync } from "node:child_process"
import { readFileSync } from "node:fs"
import { resolve, dirname, join } from "node:path"
import { fileURLToPath } from "node:url"
import { isShape, isString } from "@supatype/shared"
import { parseJsonAs } from "./support/json.js"

const __dirname = dirname(fileURLToPath(import.meta.url))
const CLI_BIN = resolve(__dirname, "../bin/supatype.js")
const PACKAGE_VERSION = parseJsonAs(readFileSync(join(__dirname, "../package.json"), "utf8"), isShape({ version: isString })).version

function runCli(args: string[]): { stdout: string; stderr: string; exitCode: number } {
  const result = spawnSync(process.execPath, [CLI_BIN, ...args], {
    encoding: "utf8",
    timeout: 60_000,
  })
  if (result.signal) {
    throw new Error(
      `CLI subprocess killed by ${result.signal} after the spawn timeout. `
        + `Args: ${args.join(" ")}. This is usually machine contention, not a CLI fault.`,
    )
  }
  return {
    stdout: String(result.stdout ?? ""),
    stderr: String(result.stderr ?? ""),
    exitCode: result.status ?? 1,
  }
}

describe("CLI binary (requires built dist/)", () => {
  it("--help lists all top-level commands", () => {
    const { stdout, exitCode } = runCli(["--help"])
    expect(exitCode).toBe(0)
    const commands = [
      "init",
      "dev",
      "push",
      "diff",
      "pull",
      "doctor",
      "introspect",
      "adopt",
      "generate",
      "migrate",
      "rollback",
      "reset",
      "seed",
      "keys",
      "app",
      "self-host",
      "self-update",
      "login",
      "logout",
      "whoami",
      "sso",
    ]
    for (const cmd of commands) {
      expect(stdout, `Expected '${cmd}' in --help output`).toContain(cmd)
    }
  })

  it("--version prints package.json version", () => {
    const { stdout, exitCode } = runCli(["--version"])
    expect(exitCode).toBe(0)
    expect(stdout.trim()).toBe(PACKAGE_VERSION)
  })

  it("build --help describes the build wrapper and its options", () => {
    const { stdout, exitCode } = runCli(["build", "--help"])
    expect(exitCode).toBe(0)
    expect(stdout).toMatch(/production build/)
    for (const option of ["--env <name>", "--allow-local"]) expect(stdout).toContain(option)
  })

  it("self-update --help describes the command", () => {
    const { stdout, exitCode } = runCli(["self-update", "--help"])
    expect(exitCode).toBe(0)
    expect(stdout.toLowerCase()).toMatch(/npm|update/)
  })

  it("init --help describes the init command", () => {
    const { stdout, exitCode } = runCli(["init", "--help"])
    expect(exitCode).toBe(0)
    expect(stdout).toContain("Scaffold")
  })

  it("push --help describes the push command and --yes flag", () => {
    const { stdout, exitCode } = runCli(["push", "--help"])
    expect(exitCode).toBe(0)
    expect(stdout).toContain("--yes")
    expect(stdout).toContain("--connection")
  })

  it("diff --help describes the diff command", () => {
    const { stdout, exitCode } = runCli(["diff", "--help"])
    expect(exitCode).toBe(0)
    expect(stdout).toContain("without applying them")
    expect(stdout).toContain("migrate")
  })

  it("pull --help describes scaffold pull command", () => {
    const { stdout, exitCode } = runCli(["pull", "--help"])
    expect(exitCode).toBe(0)
    expect(stdout).toContain("Scaffold")
    expect(stdout).toContain("--dry-run")
  })

  it("doctor --help describes drift report command", () => {
    const { stdout, exitCode } = runCli(["doctor", "--help"])
    expect(exitCode).toBe(0)
    expect(stdout).toContain("drift")
    expect(stdout).toContain("--strict")
  })

  it("introspect --help describes database introspection command", () => {
    const { stdout, exitCode } = runCli(["introspect", "--help"])
    expect(exitCode).toBe(0)
    expect(stdout).toContain("Introspect")
    expect(stdout).toContain("--json")
  })

  it("adopt --help describes adoption ceremony command", () => {
    const { stdout, exitCode } = runCli(["adopt", "--help"])
    expect(exitCode).toBe(0)
    expect(stdout).toContain("adopt")
    expect(stdout).toContain("--yes")
  })

  it("reset --help shows --yes flag", () => {
    const { stdout, exitCode } = runCli(["reset", "--help"])
    expect(exitCode).toBe(0)
    expect(stdout).toContain("--yes")
  })

  it("app --help describes the app command with add/remove subcommands", () => {
    const { stdout, exitCode } = runCli(["app", "--help"])
    expect(exitCode).toBe(0)
    expect(stdout).toContain("add")
    expect(stdout).toContain("remove")
  })

  it("app add --help shows --static and --port options", () => {
    const { stdout, exitCode } = runCli(["app", "add", "--help"])
    expect(exitCode).toBe(0)
    expect(stdout).toContain("--static")
    expect(stdout).toContain("--port")
  })

  it("self-host --help shows compose only", () => {
    const { stdout, exitCode } = runCli(["self-host", "--help"])
    expect(exitCode).toBe(0)
    const commandsSection = stdout.split("Commands:")[1] ?? ""
    expect(commandsSection).toContain("compose")
    expect(commandsSection).not.toContain("install-service")
    expect(commandsSection).not.toContain("native")
    expect(commandsSection).not.toContain("backup")
    expect(stdout).not.toContain("--output-dir")
  })

  // One spawn per test: each CLI start can take several seconds on a loaded machine, and three
  // of them in one test shared a single test timeout and ran past it under a parallel suite.
  it.each(["push", "deploy", "dev"])("%s --help shows --overwrite-drift", (command) => {
    const { stdout, exitCode } = runCli([command, "--help"])
    expect(exitCode).toBe(0)
    expect(stdout).toContain("--overwrite-drift")
  })

  it("push --help shows --run-hooks", () => {
    const { stdout, exitCode } = runCli(["push", "--help"])
    expect(exitCode).toBe(0)
    expect(stdout).toContain("--run-hooks")
  })

  it("push --help shows --dry-run", () => {
    expect(runCli(["push", "--help"]).stdout).toContain("--dry-run")
  })

  it("diff --help shows --sql", () => {
    expect(runCli(["diff", "--help"]).stdout).toContain("--sql")
  })

  it("self-host compose --help shows compose subcommands", () => {
    const { stdout, exitCode } = runCli(["self-host", "compose", "--help"])
    expect(exitCode).toBe(0)
    expect(stdout).toContain("render")
    expect(stdout).toContain("up")
    expect(stdout).toContain("down")
    expect(stdout).toContain("status")
    expect(stdout).toContain("logs")
  })

  it("unknown command exits non-zero", () => {
    const { exitCode } = runCli(["doesnotexist"])
    expect(exitCode).not.toBe(0)
  })
})
