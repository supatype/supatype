/**
 * `mcp.app.limits` in `supatype.config.ts`: the caps a project asks for on its app MCP. The server
 * holds each to the platform's own ceiling, so a value above it is lowered there, never refused here.
 */
import { isJsonObject, type ManifestMcpLimits } from "@supatype/shared"

/** `mcp.app.limits`: each a whole number of at least 1, and each optional. */
export interface McpAppLimitsConfig {
  /** Tool calls one signed-in user may have in flight at once. */
  perUserInFlight?: number
  /** Tool calls one signed-in user may make in a minute. */
  perUserPerMinute?: number
  /** Tool calls the whole project may have in flight at once. */
  perProjectInFlight?: number
}

/** Each config key and the manifest key it is written to. */
const LIMIT_KEYS = [
  ["perUserInFlight", "per_user_in_flight"],
  ["perUserPerMinute", "per_user_per_minute"],
  ["perProjectInFlight", "per_project_in_flight"],
] as const

/** The refusal for a value that is not a whole number of at least 1: why, and what to write instead. */
function badLimit(path: string, value: unknown, filename: string): Error {
  return new Error(
    `${filename}: ${path} must be a whole number of at least 1, got ${JSON.stringify(value)}. ` +
      "A cap of 0 or less would turn away every call, and a fraction cannot count calls. " +
      `Leave ${path} out to use the platform default, or set it to 1 or more.`,
  )
}

/** The checks for `mcp.app.limits`, refused when the config is read. */
export function validateMcpAppLimits(limits: unknown, filename: string): void {
  if (limits === undefined) return
  if (!isJsonObject(limits)) {
    throw new Error(`${filename}: mcp.app.limits must be an object, as in { perUserInFlight: 2 }`)
  }
  const known = LIMIT_KEYS.map(([key]) => key)
  for (const key of Object.keys(limits)) {
    if (!(known as readonly string[]).includes(key)) {
      throw new Error(`${filename}: mcp.app.limits.${key} is not a limit (${known.join(", ")})`)
    }
  }
  for (const key of known) {
    const value = limits[key]
    if (value !== undefined && !(typeof value === "number" && Number.isInteger(value) && value >= 1)) {
      throw badLimit(`mcp.app.limits.${key}`, value, filename)
    }
  }
}

/** The manifest's `mcp_app.limits`, or undefined when the config sets none. */
export function manifestLimitsOf(limits: McpAppLimitsConfig | undefined): ManifestMcpLimits | undefined {
  if (limits === undefined) return undefined
  const out: ManifestMcpLimits = {}
  for (const [key, manifestKey] of LIMIT_KEYS) {
    const value = limits[key]
    if (value !== undefined) out[manifestKey] = value
  }
  return Object.keys(out).length === 0 ? undefined : out
}
