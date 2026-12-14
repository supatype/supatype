/**
 * Compiles an integration's `erasure` block: topic to operation. A rule is exactly one operation
 * plus the optional settings of decision 38 (`tenant.body`, `requires`, `forbids`, and for an
 * `eraseSubject` rule `eraseSubjectFallback`). Whether an unsigned tenant needs `tenant.body` is a
 * push check, because it compares the rule with the integration's `events`.
 */
import type { ErasureRuleSpec } from "@supatype/types"
import { asObject, fail, readSettings, requireString, stringList, type Raw } from "./compile-values.js"

const OPERATIONS = ["eraseSubject", "eraseTenant", "removeConnection"] as const
const RULE_KEYS = [...OPERATIONS, "eraseSubjectFallback", "tenant", "requires", "forbids"] as const

/** Dotted segments with an optional `|host`, `|lower` or `|tail` filter: no empty segment, no blank. */
const PATH = /^[^\s.|]+(\.[^\s.|]+)*(\|(host|lower|tail))?$/

function pathAt(value: string, at: string): string {
  return PATH.test(value) ? value : fail(at, `${JSON.stringify(value)} is not a path such as "customer.id" (dotted names, optional |host, |lower or |tail)`)
}

/** `tenant: { body: <path> }`, or nothing when the rule does not name one. */
function compileTenant(rule: Raw, at: string): Pick<ErasureRuleSpec, "tenant"> {
  if (rule["tenant"] === undefined) return {}
  const place = `${at}.tenant`
  const tenant = asObject(rule["tenant"], place)
  if (Object.keys(tenant).join() !== "body") fail(place, 'must be { body: "<path>" }')
  return { tenant: { body: pathAt(requireString(tenant, "body", place), `${place}.body`) } }
}

/** `requires` or `forbids`: a list of paths. */
function compilePaths(rule: Raw, key: "requires" | "forbids", at: string): Pick<ErasureRuleSpec, "requires" | "forbids"> {
  if (rule[key] === undefined) return {}
  const paths = stringList(rule[key], `${at}.${key}`)
  return { [key]: paths.map((path, index) => pathAt(path, `${at}.${key}[${index}]`)) }
}

function compileOptions(rule: Raw, at: string): Pick<ErasureRuleSpec, "tenant" | "requires" | "forbids"> {
  return { ...compileTenant(rule, at), ...compilePaths(rule, "requires", at), ...compilePaths(rule, "forbids", at) }
}

function compileOperation(rule: Raw, at: string): ErasureRuleSpec {
  const fallback = rule["eraseSubjectFallback"]
  if (fallback !== undefined && rule["eraseSubject"] === undefined) fail(`${at}.eraseSubjectFallback`, "is only for an eraseSubject rule")
  if (rule["eraseTenant"] === true) return { eraseTenant: true }
  if (rule["removeConnection"] === true) return { removeConnection: true }
  if (rule["eraseSubject"] === undefined) return fail(at, `${OPERATIONS.find((key) => rule[key] !== undefined) ?? ""} must be true`)
  const subject = pathAt(requireString(rule, "eraseSubject", at), `${at}.eraseSubject`)
  if (fallback === undefined) return { eraseSubject: subject }
  return { eraseSubject: subject, eraseSubjectFallback: pathAt(requireString(rule, "eraseSubjectFallback", at), `${at}.eraseSubjectFallback`) }
}

function compileRule(value: unknown, at: string): ErasureRuleSpec {
  const rule = readSettings(value, at, RULE_KEYS)
  if (OPERATIONS.filter((key) => rule[key] !== undefined).length !== 1) fail(at, `must be exactly one of ${OPERATIONS.join(", ")}`)
  return { ...compileOperation(rule, at), ...compileOptions(rule, at) }
}

export function compileErasure(value: unknown, at: string): Record<string, ErasureRuleSpec> {
  const rules = asObject(value, at)
  return Object.fromEntries(Object.keys(rules).map((topic) => [topic, compileRule(rules[topic], `${at}.${topic}`)]))
}
