import { mkdtempSync, readFileSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { describe, expect, it, vi } from "vitest"
import { restartPacing } from "../src/restart-pacing.js"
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

  it("rejects when the command cannot start", async () => {
    await expect(
      runUntilStopped("supatype-no-such-command", [], { cwd: process.cwd(), env: process.env }),
    ).rejects.toThrow()
  })
})

/** What a command run with `restartOn` did: its exit code, how often it was started and what it printed. */
interface Restarted {
  code: number
  starts: string[]
  printed: string
}

/**
 * Runs `source` with `restartOn`. It finds in `starts` the values it was given in TOKEN so far, its own
 * last, and in `ask` what asks for another run. It stays up unless it exits.
 */
async function runRestartable(source: string): Promise<Restarted> {
  const dir = mkdtempSync(join(tmpdir(), "restart-on-"))
  const write = vi.spyOn(process.stdout, "write").mockReturnValue(true)
  try {
    const runs = join(dir, "runs")
    const script = `const fs = require("node:fs"); fs.appendFileSync(process.argv[1], process.env.TOKEN + "\\n")
const starts = fs.readFileSync(process.argv[1], "utf8").trim().split("\\n"); const ask = "restart-me " + process.env.TOKEN
setInterval(() => {}, 1000); ${source}`
    const opts = { cwd: process.cwd(), env: process.env, restartOn: { request: "restart-me", tokenEnv: "TOKEN" } }
    const code = await runUntilStopped(process.execPath, ["-e", script, runs], opts)
    const starts = readFileSync(runs, "utf8").trim().split("\n")
    return { code, starts, printed: write.mock.calls.map(([chunk]) => String(chunk)).join("") }
  } finally {
    write.mockRestore()
    rmSync(dir, { recursive: true, force: true })
  }
}

// A worker under `deno run --watch` cannot end its own process, so it asks for that instead.
describe("a command that may ask to be started again", () => {
  it("is ended and started again when it asks, with a new value each time, its output passed on", async () => {
    // The request arrives in two pieces, after half a line of something else.
    const { code, starts, printed } = await runRestartable(`if (starts.length === 3) process.exit(7)
process.stdout.write("half\\nresta"); setTimeout(() => process.stdout.write(ask.slice(5) + "\\n"), 50)`)
    expect(code).toBe(7)
    expect(starts).toHaveLength(3)
    expect(new Set(starts).size).toBe(3)
    expect(printed).toBe(starts.slice(0, 2).map((token) => `half\nrestart-me ${token}\n`).join(""))
  }, 30_000)

  // A log line that quoted a caller's path restarted the worker (review of the signed calls).
  it.each([
    ["the request without the value", `"restart-me\\n"`],
    ["another value", `"restart-me " + "0".repeat(32) + "\\n"`],
    ["the request within a line", `"Refused /_" + ask + "\\n" + ask + " now\\n"`],
  ])("is left running by %s", async (_what, text) => {
    const { code, starts } = await runRestartable(`process.stdout.write(${text}); setTimeout(() => process.exit(5), 400)`)
    expect(code).toBe(5)
    expect(starts).toHaveLength(1)
  }, 30_000)

  it("waits longer between restarts when it asks as soon as it starts, and a stop ends the wait", async () => {
    const begun = Date.now()
    let stoppedAt = 0
    // Counted rather than timed, since a loaded machine starts the command slowly.
    const watch = setInterval(() => {
      const asks = vi.mocked(process.stdout.write).mock.calls.filter(([chunk]) => String(chunk).includes("restart-me"))
      if (asks.length < 7 || stoppedAt !== 0) return
      stoppedAt = Date.now()
      process.emit("SIGINT")
    }, 500)
    const { code, starts } = await runRestartable(`process.stdout.write(ask + "\\n")`).finally(() => clearInterval(watch))
    expect(code).toBe(0)
    expect(starts).toHaveLength(7)
    // The last four starts waited 0, 1, 2 and 4 seconds, and the next would have waited 5.
    expect(stoppedAt - begun).toBeGreaterThanOrEqual(7_000)
    expect(Date.now() - stoppedAt).toBeLessThan(4_000)
  }, 60_000)
})

describe("restartPacing", () => {
  it("restarts at once a few times, then waits twice as long each time, up to a limit", () => {
    const wait = restartPacing()
    expect(Array.from({ length: 8 }, () => wait(100))).toEqual([0, 0, 0, 1_000, 2_000, 4_000, 5_000, 5_000])
  })

  it("starts over after a run that lasted", () => {
    const wait = restartPacing()
    for (let i = 0; i < 6; i++) wait(100)
    expect([wait(5_000), wait(100), wait(100), wait(100)]).toEqual([0, 0, 0, 1_000])
  })
})
