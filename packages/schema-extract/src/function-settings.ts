/**
 * `functions.settings` in `supatype.config.ts`: what one edge function does differently from the
 * rest. Today that is its CORS: `cors: { origins: [...] }` replaces the project's origin list on the
 * function's own path, and `cors: "self"` hands CORS to the function's code. `supatype push` writes
 * it to the route manifest's `function_cors`, which the gateway reads.
 */
import { FUNCTION_NAME_RULE, isFunctionName, isJsonObject, type FunctionCors, type FunctionCorsMap } from "@supatype/shared"
import { isCorsOriginEntry } from "./cors-origin.js"
import { isFunctionIn, missingFunctionHint } from "./missing-functions.js"

/** One function's settings. */
export interface FunctionSettings {
  /** This function's own CORS, in place of the project's `api.corsOrigins`. */
  cors?: FunctionCors
}

/** The slice of the project config the function settings are read from. */
export interface FunctionSettingsInput {
  functions?: { settings?: Record<string, FunctionSettings> } | undefined
}

const SHAPES = `"self" or { origins: ["https://app.example.com"] }`

/** One origin of a function's list, refused with why. */
function checkOrigin(origin: unknown, at: string): void {
  const entry = typeof origin === "string" ? origin.trim() : ""
  if (!isCorsOriginEntry(entry)) {
    throw new Error(`${at} must be an array of origins (scheme://host[:port]) or "*"; not ${JSON.stringify(origin)}`)
  }
  if (entry !== "*" && new URL(entry).hostname.includes("*")) {
    throw new Error(`${at}: ${JSON.stringify(origin)} has a wildcard in its host, which never matches. Name each origin, or use "*" for every one`)
  }
}

function checkCors(cors: unknown, at: string): void {
  if (cors === undefined || cors === "self") return
  const origins = isJsonObject(cors) && Object.keys(cors).every((key) => key === "origins") ? cors["origins"] : undefined
  if (!Array.isArray(origins)) throw new Error(`${at} must be ${SHAPES}, not ${JSON.stringify(cors)}`)
  for (const origin of origins) checkOrigin(origin, `${at}.origins`)
}

function checkEntry(name: string, entry: unknown, filename: string): void {
  const at = `${filename}: functions.settings.${name}`
  if (!isFunctionName(name)) throw new Error(`${at} is not a function name: ${FUNCTION_NAME_RULE}`)
  if (!isJsonObject(entry)) throw new Error(`${at} must be an object, as in { cors: "self" }`)
  const unknown = Object.keys(entry).find((key) => key !== "cors")
  if (unknown !== undefined) throw new Error(`${at}.${unknown} is not a setting (cors)`)
  checkCors(entry["cors"], `${at}.cors`)
}

/** The shape checks for `functions.settings`, refused when the config is read. */
export function validateFunctionSettings(cfg: Readonly<Record<string, unknown>>, filename: string): void {
  const functions = cfg["functions"]
  const settings = isJsonObject(functions) ? functions["settings"] : undefined
  if (settings === undefined) return
  if (!isJsonObject(settings)) throw new Error(`${filename}: functions.settings must be an object of function name to { cors }`)
  for (const [name, entry] of Object.entries(settings)) checkEntry(name, entry, filename)
}

/** An origin as a browser sends it: lower case, no trailing slash, no default port. */
function browserOrigin(entry: string): string {
  return entry === "*" ? entry : new URL(entry).origin
}

function manifestCors(cors: FunctionCors): FunctionCors {
  if (cors === "self") return cors
  return { origins: [...new Set(cors.origins.map((origin) => browserOrigin(origin.trim())))] }
}

/**
 * The manifest's `function_cors` for `config`. Empty when no function sets one, so the key is removed
 * and a setting taken out of the config stops. Read after the config's own checks have passed.
 */
export function manifestFunctionCors(config: FunctionSettingsInput): FunctionCorsMap {
  return Object.fromEntries(
    Object.entries(config.functions?.settings ?? {}).flatMap(([name, { cors }]) => (cors === undefined ? [] : [[name, manifestCors(cors)]])),
  )
}

/**
 * Lines naming each `functions.settings` entry that no edge function in `functionsDirs` answers to:
 * a mistyped name would otherwise leave the function it meant on the project's list, silently.
 */
export function validateFunctionSettingsFunctions(config: FunctionSettingsInput, functionsDirs: readonly string[], cwd: string): string[] {
  return Object.keys(config.functions?.settings ?? {})
    .filter((name) => !isFunctionIn(functionsDirs, name))
    .map((name) => `  functions.settings.${name} (${missingFunctionHint(functionsDirs, cwd, name)})`)
}
