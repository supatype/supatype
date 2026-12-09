import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import type { SpawnOptions } from "node:child_process"
import { join } from "node:path"
import { afterEach, describe, expect, it, vi } from "vitest"

/** How long the stand-in spawn holds the thread after the child has started. */
const SPAWN_HOLD_MS = 400

vi.mock("node:child_process", async () => {
  const actual = await vi.importActual<typeof import("node:child_process")>("node:child_process")
  return { ...actual, spawn: (command: string, args: readonly string[], options: SpawnOptions) => held(actual.spawn(command, args, options)) }
})

/** Holds the thread, as a loaded machine does inside spawn, then hands the started child back. */
function held<T>(child: T): T {
  const until = Date.now() + SPAWN_HOLD_MS
  while (Date.now() < until) {
    // Busy on purpose: the child is already running while this waits.
  }
  return child
}

const { FAST_CRASH_LIMIT, ProcessManager } = await import("../src/process-manager.js")

/**
 * On a loaded machine `spawn` can take longer to return than the quick-crash window. The child is
 * already running by then, so a life timed from after `spawn` came out too short: a service that
 * ran a while before each crash was counted as crashing at once, and its waits grew.
 */
let dir = ""
let proc: InstanceType<typeof ProcessManager> | undefined

afterEach(async () => {
  await proc?.stop()
  proc = undefined
  rmSync(dir, { recursive: true, force: true })
})

describe("ProcessManager when spawn itself is slow", () => {
  it("times a run from before the spawn, so a run that lasted is not counted as a quick crash", async () => {
    dir = mkdtempSync(join(tmpdir(), "supatype-slow-spawn-"))
    const lines: string[] = []
    const script = `console.log("ran"); setTimeout(() => process.exit(1), 250)`
    proc = new ProcessManager(process.execPath, ["-e", script], {
      label: "svc",
      pidDir: dir,
      initialBackoffMs: 20,
      maxBackoffMs: 1_000,
      fastCrashMs: 100,
      onLine: (line) => void lines.push(line),
    })
    proc.start()
    const waits = () => lines.filter((line) => line.includes("restarting in"))
    await vi.waitUntil(() => waits().length > FAST_CRASH_LIMIT, { timeout: 12_000 })
    expect(waits().map((line) => line.replace(/.*restarting in /, ""))).toEqual(waits().map(() => "20ms"))
    expect(lines.some((line) => line.includes("retried less often"))).toBe(false)
  }, 15_000)
})
