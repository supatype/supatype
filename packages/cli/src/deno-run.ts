/** Running Deno to its end and reading what it answered. */
import { spawnSync, type SpawnSyncOptions } from "node:child_process"

/** What a run of Deno answered. */
export interface DenoRun {
  status: number | null
  stdout: string
  stderr: string
}

export function runDeno(denoBin: string, args: readonly string[], options: SpawnSyncOptions): DenoRun {
  const result = spawnSync(denoBin, [...args], { stdio: "pipe", windowsHide: true, ...options, encoding: "utf8" })
  // Deno that could not be started, or was stopped for taking too long, wrote nothing about it itself.
  const stderr = [String(result.stderr ?? ""), result.error?.message ?? ""].filter((text) => text !== "").join("\n")
  return { status: result.status, stdout: String(result.stdout ?? ""), stderr }
}
