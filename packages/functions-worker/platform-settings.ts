/**
 * What the platform configures the worker with, read once, before any function is loaded.
 *
 * `Deno.env` is one environment for the whole process, isolates included, and a function may change
 * it. So nothing below is looked up again: what the worker does for one function does not depend on
 * what another has written there.
 */
import { stackOrigin } from "./stack-fetch.ts"
import { CORES, MEMORY } from "./worker-size.ts"
import type { WorkerSizeSettings } from "./worker-size.ts"

export interface PlatformSettings extends WorkerSizeSettings {
  port: number
  /** Every address in its container; `functions serve` and native dev name 127.0.0.1. */
  hostname: string
  /** The one route a pinned worker serves (a per-function or per-hook pod), or undefined. */
  functionName: string | undefined
  /** `ctx.url`. */
  url: string
  /** `ctx.publicUrl` as the deployment set it, or "". */
  publicUrl: string
  anonKey: string
  region: string
  /** `ctx.dbUrl`: off unless the operator set SUPATYPE_FUNCTIONS_DB_URL. Never `DATABASE_URL`. */
  dbUrl: string | undefined
  /** The origin the forwarding secret may be sent to, or null. */
  stackOrigin: string | null
  /** The comma-separated public routes granted the service-role key, when no routes file is written. */
  serviceRoleRoutes: string
  /** The file that list is read from, on every call, or "". */
  serviceRoleRoutesFile: string
  /** The stack's manifest, which names its hooks, or "". */
  manifestPath: string
  /** How long requests in flight get on a stop, as `SUPATYPE_FUNCTIONS_DRAIN_MS` spells it. */
  drainMs: string | undefined
  /**
   * Whether a caller is told why a function failed, and which functions there are when it asks for one
   * that is not there. Only local development sets SUPATYPE_FUNCTIONS_ERROR_DETAILS to "true";
   * anything else keeps the text to the log and lists nothing.
   */
  errorDetails: boolean
}

type Env = (name: string) => string | undefined

/** The settings `env` holds now. */
export function readPlatformSettings(env: Env): PlatformSettings {
  const text = (name: string): string => env(name) ?? ""
  const dbUrl = text("SUPATYPE_DB_URL")
  return {
    port: parseInt(env("PORT") ?? "8001", 10),
    hostname: env("SUPATYPE_FUNCTIONS_HOST") ?? "0.0.0.0",
    functionName: env("SUPATYPE_FUNCTION_NAME")?.trim(),
    url: text("SUPATYPE_URL"),
    publicUrl: text("SUPATYPE_PUBLIC_URL").trim(),
    anonKey: text("SUPATYPE_ANON_KEY"),
    region: env("SUPATYPE_REGION") ?? "local",
    dbUrl: dbUrl.trim() === "" ? undefined : dbUrl,
    stackOrigin: stackOrigin(env),
    serviceRoleRoutes: text("SUPATYPE_SERVICE_ROLE_ROUTES"),
    serviceRoleRoutesFile: text("SUPATYPE_SERVICE_ROLE_ROUTES_FILE"),
    manifestPath: text("SUPATYPE_MANIFEST_PATH").trim(),
    drainMs: env("SUPATYPE_FUNCTIONS_DRAIN_MS"),
    workerCores: env(CORES),
    workerMemoryMb: env(MEMORY),
    errorDetails: env("SUPATYPE_FUNCTIONS_ERROR_DETAILS") === "true",
  }
}
