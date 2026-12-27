import { mkdtempSync, readFileSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { describe, expect, it, vi } from "vitest"
import { runUntilStopped } from "../src/run-until-stopped.js"

/**
 * `functions serve` runs Deno through this. Ctrl+C reaches Deno as well as the CLI, and Deno can
 * exit from it before the CLI hears the signal, so a deliberate stop used to be reported as
 * "Function server exited with errors." and exit 1.
 */
function exitWith(source: string): Promise<number> {
  return runUntilStopped(process.execPath, ["-e", source], { cwd: process.cwd(), env: process.env })
}

describe("runUntilStopped", () => {
  it("resolves to the command's exit code", async () => {
    expect(await exitWith("process.exit(3)")).toBe(3)
  })

  it("takes the exit code of a command stopped with Ctrl+C as a clean stop", async () => {
    expect(await exitWith("process.exit(130)")).toBe(0)
  })

  it.skipIf(process.platform === "win32")("takes a command ended by SIGINT as a clean stop", async () => {
    expect(await exitWith("process.kill(process.pid, 'SIGINT')")).toBe(0)
  })

  // A worker under `deno run --watch` cannot end its own process, so it prints a request instead.
  it("ends a command that prints the restart text and starts it again, passing its output on", async () => {
    const dir = mkdtempSync(join(tmpdir(), "restart-on-"))
    const printed = vi.spyOn(process.stdout, "write").mockReturnValue(true)
    try {
      const runs = join(dir, "runs")
      const source = `const fs = require("node:fs"); fs.appendFileSync(process.argv[1], "x")
if (fs.readFileSync(process.argv[1], "utf8").length === 3) process.exit(7)
process.stdout.write("please rest"); setTimeout(() => process.stdout.write("art-me now"), 50); setInterval(() => {}, 1000)`
      const opts = { cwd: process.cwd(), env: process.env, restartOn: "restart-me" }
      expect(await runUntilStopped(process.execPath, ["-e", source, runs], opts)).toBe(7)
      expect(readFileSync(runs, "utf8")).toBe("xxx")
      expect(printed.mock.calls.map(([chunk]) => String(chunk)).join("")).toBe("please restart-me nowplease restart-me now")
    } finally {
      printed.mockRestore()
      rmSync(dir, { recursive: true, force: true })
    }
  }, 30_000)

  it("rejects when the command cannot start", async () => {
    await expect(
      runUntilStopped("supatype-no-such-command", [], { cwd: process.cwd(), env: process.env }),
    ).rejects.toThrow()
  })
})
