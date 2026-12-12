/**
 * Compiles the definitions a project wrote (`integrations/<name>/index.ts`) to the JSON the server
 * reads, the manifest's `integrations` map (the contract's section 1.4). Durations become whole
 * seconds, every `env("NAME")` becomes `{ env: ["NAME"] }`, defaults are filled. A definition the
 * server could not use fails here, naming the integration and the setting.
 */
import type { ErasureRuleSpec, IntegrationMap, IntegrationSpec } from "@supatype/types"
import { compileConnection } from "./compile-connection.js"
import { compileEvents } from "./compile-events.js"
import { compileSignIn } from "./compile-signin.js"
import { asObject, fail, onlyKeys, requireString, type Raw, type TemplateUse } from "./compile-values.js"

export { IntegrationCompileError } from "./compile-values.js"

const DEFINITION_KEYS = ["name", "tenant", "tenantPattern", "signIn", "events", "connection", "erasure"] as const
const NAME_PATTERN = /^[a-z][a-z0-9_-]{0,39}$/
/** RE2 has no look-around and no back-references; a pattern that needs them would load nowhere. */
const NOT_RE2 = /\(\?<?[=!]|\\[1-9]|\\k</

/** The integration's name as the server keys it, or a failure saying what a name may be. */
function compileName(def: Raw): string {
  const name = def["name"]
  if (typeof name !== "string" || !NAME_PATTERN.test(name)) {
    fail("integration", `name ${JSON.stringify(name)} must be lower case letters, digits, "_" or "-", starting with a letter, up to 40 characters`)
  }
  return name
}

function compileTenantPattern(value: unknown, at: string): string {
  if (typeof value !== "string" || value.length === 0) fail(at, "must be a non-empty pattern")
  try {
    new RegExp(value)
  } catch {
    fail(at, `${JSON.stringify(value)} is not a valid pattern`)
  }
  if (NOT_RE2.test(value)) fail(at, `${JSON.stringify(value)} uses look-around or a back-reference, which the server's pattern engine does not have`)
  return value
}

function compileRule(value: unknown, at: string): ErasureRuleSpec {
  const rule = asObject(value, at)
  onlyKeys(rule, ["eraseSubject", "eraseTenant", "removeConnection"], at)
  const keys = Object.keys(rule)
  if (keys.length !== 1) fail(at, "must be exactly one of eraseSubject, eraseTenant, removeConnection")
  if (rule["eraseTenant"] === true) return { eraseTenant: true }
  if (rule["removeConnection"] === true) return { removeConnection: true }
  if (rule["eraseSubject"] !== undefined) return { eraseSubject: requireString(rule, "eraseSubject", at) }
  return fail(at, `${keys[0] ?? ""} must be true`)
}

function compileErasure(value: unknown, at: string): Record<string, ErasureRuleSpec> {
  const rules = asObject(value, at)
  return Object.fromEntries(Object.keys(rules).map((topic) => [topic, compileRule(rules[topic], `${at}.${topic}`)]))
}

function compileBlocks(def: Raw, at: string, use: TemplateUse): Omit<IntegrationSpec, "name" | "tenantPattern"> {
  return {
    ...(def["signIn"] !== undefined && { signIn: compileSignIn(def["signIn"], `${at}.signIn`) }),
    ...(def["events"] !== undefined && { events: compileEvents(def["events"], `${at}.events`) }),
    ...(def["connection"] !== undefined && { connection: compileConnection(def["connection"], `${at}.connection`, use) }),
    ...(def["erasure"] !== undefined && { erasure: compileErasure(def["erasure"], `${at}.erasure`) }),
  }
}

function compileOne(definition: unknown): IntegrationSpec {
  const def = asObject(definition, "integration")
  const name = compileName(def)
  const at = `integration "${name}"`
  onlyKeys(def, DEFINITION_KEYS, at)
  const use: TemplateUse = { tenant: false }
  const blocks = compileBlocks(def, at, use)
  if (use.tenant && def["tenantPattern"] === undefined) {
    fail(`${at}.tenantPattern`, "is required because a URL template uses {tenant}; without it a tenant could point the server anywhere")
  }
  const tenantPattern = def["tenantPattern"] === undefined ? undefined : compileTenantPattern(def["tenantPattern"], `${at}.tenantPattern`)
  return { name, ...(tenantPattern !== undefined && { tenantPattern }), ...blocks }
}

/** The manifest's `integrations` map for `defs` (read from a module as JSON, so unchecked), by name. Throws {@link IntegrationCompileError}. */
export function compileIntegrations(defs: readonly unknown[]): IntegrationMap {
  const map: IntegrationMap = {}
  for (const def of defs) {
    const spec = compileOne(def)
    if (map[spec.name] !== undefined) fail(`integration "${spec.name}"`, "is defined twice")
    map[spec.name] = spec
  }
  return map
}
