/**
 * How the secrets an integration definition names with `env("NAME")` reach the server on a machine
 * the project runs itself: the compose file and native dev.
 *
 * The server never reads `NAME`. It reads `SUPATYPE_INTEGRATION_<NAME>`, so a definition cannot point
 * it at its own secrets (`SUPATYPE_JWT_SECRET` and the rest). The value stays in the user's `.env` or
 * shell; the compose file names the variable only. A name with no value is left unset, and the server
 * answers 503 `secret_missing` on the part that needs it.
 */
import { isJsonObject } from "@supatype/shared"
import type { IntegrationMap } from "@supatype/types"

/** The prefix the server reads. */
export const INTEGRATION_ENV_PREFIX = "SUPATYPE_INTEGRATION_"

/** The server's variable for the secret a definition calls `name`. */
export function integrationServerVar(name: string): string {
  return `${INTEGRATION_ENV_PREFIX}${name}`
}

function collectNames(node: unknown, names: Set<string>): void {
  if (Array.isArray(node)) {
    for (const item of node) collectNames(item, names)
    return
  }
  if (!isJsonObject(node)) return
  const refs = node["env"]
  if (Array.isArray(refs) && refs.every((ref) => typeof ref === "string")) {
    for (const ref of refs) if (typeof ref === "string") names.add(ref)
    return
  }
  for (const child of Object.values(node)) collectNames(child, names)
}

/** Every `env("NAME")` name the compiled definitions reference, each once, sorted. */
export function integrationSecretNames(integrations: IntegrationMap): string[] {
  const names = new Set<string>()
  collectNames(integrations, names)
  return [...names].sort()
}

/**
 * The compose server service's `environment:` lines for the names, one `SUPATYPE_INTEGRATION_<NAME>:
 * ${<NAME>:-}` each. Empty text when no definition references a secret.
 */
export function composeIntegrationEnv(names: readonly string[]): string {
  if (names.length === 0) return ""
  const lines = names.map((name) => `      ${integrationServerVar(name)}: "\${${name}:-}"\n`)
  return `      # Secrets the integration definitions name with env("NAME"): set each in .env.\n${lines.join("")}`
}

/** The environment a secret name is looked up in. */
export type SecretEnvironment = Readonly<Record<string, string | undefined>>

/** Each name `environment` has a non-empty value for, by name. The one rule for "is this secret set". */
export function setSecretValues(names: readonly string[], environment: SecretEnvironment): Record<string, string> {
  const set: Record<string, string> = {}
  for (const name of names) {
    const value = environment[name]
    if (value !== undefined && value !== "") set[name] = value
  }
  return set
}

/**
 * The same variables for the native dev server, from `.env` over the shell. A name with no value is
 * left out, so the server sees it unset rather than empty.
 */
export function nativeIntegrationEnv(names: readonly string[], environment: SecretEnvironment): Record<string, string> {
  return Object.fromEntries(Object.entries(setSecretValues(names, environment)).map(([name, value]) => [integrationServerVar(name), value]))
}

/**
 * One warning per secret an integration needs and `environment` does not hold, for a stack this machine
 * runs: the server answers 503 `secret_missing` on the part that needs it. Names only, never a value.
 */
export function unsetSecretWarnings(integrations: IntegrationMap, environment: SecretEnvironment): string[] {
  return Object.entries(integrations).flatMap(([integration, spec]) => {
    const names = integrationSecretNames({ [integration]: spec })
    const set = setSecretValues(names, environment)
    return names
      .filter((name) => !Object.hasOwn(set, name))
      .map((name) => `${name} is not set; integration ${integration} will refuse signed requests`)
  })
}

/** The variables a schema's own declarations name. */
export interface SchemaSecretNames {
  webhooks: readonly string[]
  emails: readonly string[]
}

export const NO_SCHEMA_NAMES: SchemaSecretNames = { webhooks: [], emails: [] }

/** What is said of a schema variable with no value, by the declaration that names it. */
const UNSET_SCHEMA_SECRET: Record<keyof SchemaSecretNames, string> = {
  webhooks: "a webhook will not be reached",
  emails: "an email will not be sent",
}

/** Warn once for each schema variable `environment` has no value for. */
export function warnUnsetSchemaSecrets(names: SchemaSecretNames, environment: SecretEnvironment, warn: (message: string) => void): void {
  for (const kind of ["webhooks", "emails"] as const) {
    const set = setSecretValues(names[kind], environment)
    for (const name of names[kind].filter((item) => !Object.hasOwn(set, item))) warn(`${name} is not set; ${UNSET_SCHEMA_SECRET[kind]}`)
  }
}
