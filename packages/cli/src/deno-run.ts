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
  return { status: result.status, stdout: String(result.stdout ?? ""), stderr: String(result.stderr ?? "") }
}
