import { execFileSync } from "node:child_process"
import { copyFileSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterEach, describe, expect, it } from "vitest"
import { askDockerSync, runDocker } from "../src/docker-exec.js"

/**
 * A call given up on at its limit used to kill the top process only: `docker compose` and what it
 * started kept running with their working directory and handles held, which on Windows failed the
 * removal of the folder with EBUSY. The whole tree must be gone once the call has resolved.
 */
const dirs: string[] = []
const grandchildren: number[] = []

afterEach(() => {
  for (const pid of grandchildren.splice(0)) {
    try {
      process.kill(pid, "SIGKILL")
    } catch {
      // Already gone, which is the point.
    }
  }
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 })
})

// On Windows a child of a killed process dies with it unless it left the job its parent ran in, as
// the processes docker compose starts do; `detached` leaves it. Elsewhere it stays in the group.
const SCRIPT = `
const { spawn } = require("node:child_process")
const { writeFileSync } = require("node:fs")
const grandchild = spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], { stdio: "ignore", detached: process.platform === "win32" })
writeFileSync(process.argv[2], String(grandchild.pid))
setInterval(() => {}, 1000)
`

/** A directory with a stand-in `docker` (node itself) that starts a grandchild and then hangs. */
function standIn(): { dir: string; script: string; pidFile: string; env: NodeJS.ProcessEnv } {
  const dir = mkdtempSync(join(tmpdir(), "supatype-docker-tree-"))
  dirs.push(dir)
  copyFileSync(process.execPath, join(dir, process.platform === "win32" ? "docker.exe" : "docker"))
  const script = join(dir, "hang.js")
  writeFileSync(script, SCRIPT)
  const sep = process.platform === "win32" ? ";" : ":"
  // Windows spells the variable `Path`: keeping both spellings would leave it unclear which one wins.
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => key.toUpperCase() !== "PATH"))
  env.PATH = `${dir}${sep}${process.env.PATH ?? process.env.Path ?? ""}`
  return { dir, script, pidFile: join(dir, "grandchild.pid"), env }
}

/** Whether the process still runs: one that has been killed but not yet reaped (a zombie) is gone. */
function alive(pid: number): boolean {
  try {
    process.kill(pid, 0)
  } catch {
    return false
  }
  return !isZombie(pid)
}

function isZombie(pid: number): boolean {
  try {
    if (process.platform === "linux") return /^d+ (.*) Z/.test(readFileSync(`/proc/${pid}/stat`, "utf8"))
    if (process.platform === "darwin") return execFileSync("ps", ["-o", "stat=", "-p", String(pid)], { encoding: "utf8" }).trim().startsWith("Z")
  } catch {
    return true
  }
  return false
}

async function grandchildPid(pidFile: string): Promise<number> {
  for (let i = 0; i < 100; i++) {
    if (existsSync(pidFile)) {
      const text = readFileSync(pidFile, "utf8")
      if (text !== "") {
        const pid = Number(text)
        grandchildren.push(pid)
        return pid
      }
    }
    await new Promise((resolve) => setTimeout(resolve, 50))
  }
  throw new Error("the stand-in never started its grandchild")
}

describe("a docker call that runs past its limit", () => {
  it("ends what it started too, before the call resolves", async () => {
    const place = standIn()
    const answer = runDocker([place.script, place.pidFile], { shell: false, env: place.env, timeoutMs: 3_000 })
    const pid = await grandchildPid(place.pidFile)
    expect(alive(pid)).toBe(true)
    const result = await answer
    expect(result.timedOut).toBe(true)
    expect(alive(pid)).toBe(false)
  }, 20_000)

  // On Windows a synchronous call cannot end a tree whose parent spawnSync has already killed.
  it.skipIf(process.platform === "win32")("ends what a synchronous call started too", async () => {
    const place = standIn()
    const answer = askDockerSync([place.script, place.pidFile], { env: place.env, timeoutMs: 3_000 })
    expect(answer.timedOut).toBe(true)
    const pid = await grandchildPid(place.pidFile)
    for (let i = 0; i < 40 && alive(pid); i++) await new Promise((resolve) => setTimeout(resolve, 50))
    expect(alive(pid)).toBe(false)
  }, 20_000)
})
