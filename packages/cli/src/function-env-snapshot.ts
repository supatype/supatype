/**
 * Reads per-function env files and the service-role key file for the worker the CLI starts.
 *
 * The worker denies those files with --deny-read, so the CLI reads their contents here and passes
 * them in SUPATYPE_FUNCTION_ENV_SNAPSHOT; the worker deletes that value before importing handlers.
 * Same shape and path normalization as packages/functions-worker/secret-env.ts.
 */
import { readFileSync, readdirSync } from "node:fs"

export interface FunctionEnvSnapshot {
  dotenv?: Record<string, string>
  managed?: Record<string, string>
  serviceRoleKey?: string
}

function snapshotPath(path: string): string {
  const normalized = path.replaceAll("\\", "/")
  return normalized.length > 1 ? normalized.replace(/\/+$/, "") : normalized
}

function readOptional(path: string): string | undefined {
  try {
    return readFileSync(path, "utf8")
  } catch {
    return undefined
  }
}

function entryNames(dir: string): string[] {
  try {
    return readdirSync(dir)
  } catch {
    return []
  }
}

function isFunctionDotenvFile(name: string): boolean {
  return name.startsWith(".env.") && name.endsWith(".local") && name !== ".env.local"
}

function isFunctionManagedFile(name: string): boolean {
  return name.startsWith("fn.") && name.endsWith(".json") && name.length > "fn..json".length
}

function readMatching(dir: string, accept: (name: string) => boolean): Record<string, string> {
  const found: Record<string, string> = {}
  if (dir === "") return found
  for (const name of entryNames(dir)) {
    if (!accept(name)) continue
    const path = `${dir}/${name}`
    const text = readOptional(path)
    if (text !== undefined) found[snapshotPath(path)] = text
  }
  return found
}

export interface FunctionEnvSnapshotSources {
  functionsDir?: string | undefined
  managedEnvFile?: string | undefined
  keyPath?: string | undefined
}

export function functionEnvSnapshot(sources: FunctionEnvSnapshotSources): FunctionEnvSnapshot | undefined {
  const snapshot: FunctionEnvSnapshot = {}
  const functionsDir = (sources.functionsDir ?? "").replace(/[\\/]+$/, "")
  const dotenv = readMatching(functionsDir, isFunctionDotenvFile)
  if (Object.keys(dotenv).length > 0) snapshot.dotenv = dotenv
  const managedEnvFile = sources.managedEnvFile ?? ""
  const slash = Math.max(managedEnvFile.lastIndexOf("/"), managedEnvFile.lastIndexOf("\\"))
  const managedDir = slash < 0 ? "" : managedEnvFile.slice(0, slash)
  const managed = readMatching(managedDir, isFunctionManagedFile)
  if (Object.keys(managed).length > 0) snapshot.managed = managed
  if (sources.keyPath !== undefined) {
    const key = readOptional(sources.keyPath)
    if (key !== undefined) snapshot.serviceRoleKey = key
  }
  return Object.keys(snapshot).length > 0 ? snapshot : undefined
}
