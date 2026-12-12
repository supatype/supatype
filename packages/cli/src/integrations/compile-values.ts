/**
 * The small readers `compileIntegrations` is built from. A definition arrives as JSON a project's
 * module printed, so nothing in it is trusted: each reader checks what it takes and fails naming
 * where (`integration "partner": events.signature.secret ...`).
 */
import type { Locator, SecretRef, Value } from "@supatype/types"
import { envReferenceName } from "@supatype/types"

/** A definition that cannot be compiled. The message names the integration and the setting. */
export class IntegrationCompileError extends Error {
  constructor(message: string) {
    super(message)
    this.name = "IntegrationCompileError"
  }
}

export type Raw = Record<string, unknown>

/**
 * The placeholders a template may hold. Anything else fails the push. `key` is always the current
 * access key; `renewalKey` is the stored renewal key.
 */
export const TEMPLATE_PLACEHOLDERS: readonly string[] = ["tenant", "id", "cursor", "since", "subjectToken", "key", "renewalKey"]

const SECRET_NAME = /^[A-Z][A-Z0-9_]{0,63}$/
const DURATION = /^(\d+)([smhd])$/
const UNIT_SECONDS: Readonly<Record<string, number>> = { s: 1, m: 60, h: 3600, d: 86400 }

export function fail(at: string, message: string): never {
  throw new IntegrationCompileError(`${at}: ${message}`)
}

function isRaw(value: unknown): value is Raw {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

export function asObject(value: unknown, at: string): Raw {
  return isRaw(value) ? value : fail(at, "must be an object")
}

/** Fails on any key of `obj` not in `allowed`: a setting the reader cannot read is never skipped. */
export function onlyKeys(obj: Raw, allowed: readonly string[], at: string): void {
  const unknownKey = Object.keys(obj).find((key) => !allowed.includes(key))
  if (unknownKey !== undefined) fail(at, `"${unknownKey}" is not a setting here (known: ${allowed.join(", ")})`)
}

export function requireString(obj: Raw, key: string, at: string): string {
  const value = obj[key]
  if (typeof value !== "string" || value.length === 0) fail(`${at}.${key}`, "is required and must be a non-empty string")
  return value
}

export function optionalString(obj: Raw, key: string, at: string): string | undefined {
  return obj[key] === undefined ? undefined : requireString(obj, key, at)
}

export function stringList(value: unknown, at: string): string[] {
  const isName = (item: unknown): item is string => typeof item === "string" && item.length > 0
  if (!Array.isArray(value) || !value.every(isName)) fail(at, "must be a list of non-empty strings")
  return value.filter(isName)
}

/** "30s", "5m", "24h", "7d" as whole seconds. */
export function durationSeconds(value: unknown, at: string): number {
  const match = typeof value === "string" ? DURATION.exec(value) : null
  const seconds = match === null ? 0 : Number(match[1]) * (UNIT_SECONDS[match[2] ?? ""] ?? 0)
  if (seconds <= 0) fail(at, `must be a duration such as "30s", "5m", "24h" or "7d", not ${JSON.stringify(value)}`)
  return seconds
}

function envName(reference: unknown, at: string): string {
  const name = typeof reference === "string" ? envReferenceName(reference) : undefined
  if (name === undefined) fail(at, `must be env("NAME") so the secret stays out of the project, not a literal`)
  if (!SECRET_NAME.test(name)) fail(at, `names ${name}, which must be capitals, digits and "_", starting with a letter`)
  return name
}

/** `env("A")`, or `[env("A"), env("B")]` during a rotation. A literal fails by name. */
export function secretRef(value: unknown, at: string): SecretRef {
  if (Array.isArray(value)) {
    if (value.length !== 2) fail(at, "takes one env(...) or a pair [current, previous]")
    return { env: value.map((reference) => envName(reference, at)) }
  }
  return { env: [envName(value, at)] }
}

/** A literal string, or `env("NAME")` as a secret reference. */
export function valueOf(value: unknown, at: string): Value {
  if (typeof value !== "string") fail(at, "must be a string or env(\"NAME\")")
  return envReferenceName(value) === undefined && !value.startsWith("env(") ? value : secretRef(value, at)
}

export function locator(value: unknown, at: string): Locator {
  const obj = asObject(value, at)
  const kind = Object.keys(obj).filter((key) => key === "header" || key === "body")
  if (kind.length !== 1) fail(at, 'must name where the value sits: { header: "..." } or { body: "..." }')
  return kind[0] === "header" ? { header: requireString(obj, "header", at) } : { body: requireString(obj, "body", at) }
}

/** What templates seen so far used, so the caller can tell whether a tenant pattern is needed. */
export interface TemplateUse {
  tenant: boolean
}

/** Fails on a placeholder outside {@link TEMPLATE_PLACEHOLDERS}; notes use of `{tenant}`. */
export function checkTemplate(text: string, at: string, use: TemplateUse): string {
  for (const match of text.matchAll(/\{([^{}]*)\}/g)) {
    const name = match[1] ?? ""
    if (!TEMPLATE_PLACEHOLDERS.includes(name)) {
      fail(at, `{${name}} is not a placeholder (known: ${TEMPLATE_PLACEHOLDERS.map((p) => `{${p}}`).join(" ")})`)
    }
    if (name === "tenant") use.tenant = true
  }
  return text
}

/** A form's values: literals are checked as templates, `env("NAME")` becomes a secret reference. */
export function formValues(value: unknown, at: string, use: TemplateUse): Record<string, Value> {
  const form = asObject(value, at)
  const out: Record<string, Value> = {}
  for (const [name, raw] of Object.entries(form)) {
    const compiled = valueOf(raw, `${at}.${name}`)
    out[name] = typeof compiled === "string" ? checkTemplate(compiled, `${at}.${name}`, use) : compiled
  }
  return out
}
