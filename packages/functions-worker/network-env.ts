/**
 * The variables Deno's own networking reads: which proxy to use and which certificates to trust.
 *
 * Deno reads them from the one process environment, when an isolate makes its first request. With an
 * isolate per function they are therefore settled when the worker starts: the launcher (entrypoint.sh
 * and the CLI) passes these names in `--ignore-env`, so function code neither changes nor reads them
 * there, while Deno goes on using what the operator set. npm packages look for the same settings in
 * `process.env`, so the launcher also hands the operator's values over in SUPATYPE_NETWORK_ENV and each
 * isolate starts with them in its own copy. Ignored, not denied: reading a denied name throws, and
 * packages read these as they load.
 *
 * Functions that run in the worker's own process share everything, so nothing is passed for them.
 */
import { envNameAllowed } from "./env-allowlist.ts"
import { readIsolateLimits } from "./isolate-limits.ts"
import { runtime } from "./runtime.ts"

export const NETWORK_ENV_VAR = "SUPATYPE_NETWORK_ENV"

/** Deno and npm packages read a proxy in either case. */
const PROXY_NAMES = ["HTTP_PROXY", "HTTPS_PROXY", "ALL_PROXY", "NO_PROXY"]

export const NETWORK_ENV_NAMES: readonly string[] = [
  ...PROXY_NAMES,
  ...PROXY_NAMES.map((name) => name.toLowerCase()),
  "NODE_USE_ENV_PROXY",
  "DENO_CERT",
  "DENO_TLS_CA_STORE",
  "NODE_EXTRA_CA_CERTS",
  "SSL_CERT_FILE",
  "SSL_CERT_DIR",
  "NODE_TLS_REJECT_UNAUTHORIZED",
]

type Env = (name: string) => string | undefined

/** The value of the worker's `--ignore-env`, or "" when functions run in its own process. */
export function ignoredNetworkNames(env: Env): string {
  return readIsolateLimits(env, () => {}) === undefined ? "" : NETWORK_ENV_NAMES.join(",")
}

/** The settings `env` holds that function code may see (env-allowlist.ts). */
export function networkSettings(env: Env): Record<string, string> {
  const settings: Record<string, string> = {}
  for (const name of NETWORK_ENV_NAMES) {
    const value = env(name)
    if (value !== undefined && envNameAllowed(name)) settings[name] = value
  }
  return settings
}

/** What the launcher handed over in `text`: nothing when it is missing or not an object of strings. */
export function parseNetworkSettings(text: string | undefined): Record<string, string> {
  if (text === undefined) return {}
  const parsed: unknown = JSON.parse(text)
  if (typeof parsed !== "object" || parsed === null) return {}
  return Object.fromEntries(Object.entries(parsed).filter((entry): entry is [string, string] => typeof entry[1] === "string"))
}

if (runtime.isMainModule(import.meta.url)) {
  const env = (name: string): string | undefined => runtime.env.get(name)
  console.log(runtime.args[0] === "values" ? JSON.stringify(networkSettings(env)) : ignoredNetworkNames(env))
}
