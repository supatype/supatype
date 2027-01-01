/**
 * What an email's `when` may ask of a field: a value to equal, or an object of checks, all of which
 * must be so. {@link assertCondition} judges what is written, and {@link conditionProblem} judges it
 * against the kind of field it is about.
 */
import { EMAIL_CHECKS, isBoolean, isEmailValue, isOneOf, isString, type EmailChecks, type EmailCondition, type EmailValue } from "@supatype/shared"

/** What the extractor read of one field's condition, before it is checked. */
export type ParsedCondition = EmailValue | Record<string, EmailValue | EmailValue[]>

const isEmailCheck = isOneOf(EMAIL_CHECKS)

/** A number JavaScript holds as it was written: one with more than 15 digits is rounded without a word. */
const keepsItsDigits = (value: number): boolean => /^-?[\d.]+$/.test(String(value)) && String(value).replace(/\D/g, "").length <= 15
const isNumeric = (value: EmailValue): boolean =>
  typeof value === "number" ? keepsItsDigits(value) : typeof value === "string" && /^-?\d+(\.\d+)?$/.test(value)
const isWholeText = (value: EmailValue): boolean => Number.isSafeInteger(value) || (typeof value === "string" && /^-?\d+$/.test(value))

interface ValueRule {
  fits: (value: EmailValue) => boolean
  wanted: string
}

const TEXT: ValueRule = { fits: isString, wanted: "a string" }
const WHOLE: ValueRule = { fits: (value) => Number.isSafeInteger(value), wanted: "a whole number" }
const BIG: ValueRule = { fits: isWholeText, wanted: 'a whole number, or one in quotes such as "9007199254740993"' }
const EXACT: ValueRule = { fits: isNumeric, wanted: 'a number, or one in quotes such as "12.50". Put one with more than 15 digits in quotes' }

const NUMBER_KINDS: Record<string, ValueRule> = {
  integer: WHOLE, smallInt: WHOLE, serial: WHOLE, bigInt: BIG, bigSerial: BIG, decimal: EXACT, money: EXACT,
  float: { fits: (value) => Number.isFinite(value), wanted: "a number" },
}

/** The kinds `when` can compare. Times are left out: equality on them never matches in practice. */
const VALUE_KINDS: Record<string, ValueRule> = {
  ...NUMBER_KINDS,
  text: TEXT, email: TEXT, url: TEXT, slug: TEXT, color: TEXT, ip: TEXT, cidr: TEXT, macaddr: TEXT, uuid: TEXT,
  boolean: { fits: isBoolean, wanted: "true or false" },
}

/** The field kinds that read as one value in an email: what `when` compares, and times. */
export const DETAIL_KINDS: ReadonlySet<string> = new Set([...Object.keys(VALUE_KINDS), "enum", "datetime", "timestamp", "date", "interval"])

/** The condition's path for a message, or the path of one of its checks. */
type At = (check?: string) => string

function checksOf(parsed: Record<string, EmailValue | EmailValue[]>, at: At): EmailChecks {
  const entries = Object.entries(parsed)
  const unknown = entries.find(([check]) => !isEmailCheck(check))?.[0]
  if (unknown !== undefined || entries.length === 0) {
    const what = unknown === undefined ? "checks nothing" : `has a check named "${unknown}"`
    throw new Error(`${at()} ${what}. The checks are ${EMAIL_CHECKS.join(", ")}.`)
  }
  const { empty, in: list, ...values } = parsed
  if (empty !== undefined && !isBoolean(empty)) throw new Error(`${at("empty")} must be true or false.`)
  if (list !== undefined && (!Array.isArray(list) || list.length === 0)) {
    throw new Error(`${at("in")} must be a tuple of values such as ["a", "b"], with at least one.`)
  }
  const out: EmailChecks = { ...(empty !== undefined && { empty }), ...(list !== undefined && { in: list }) }
  for (const check of ["neq", "gt", "lt"] as const) {
    const value = values[check]
    if (value === undefined) continue
    if (Array.isArray(value)) throw new Error(`${at(check)} must be one value. Use \`in\` for several.`)
    out[check] = value
  }
  return out
}

/** The condition as the AST carries it, or an error naming what it gets wrong. */
export const assertCondition = (parsed: ParsedCondition, at: At): EmailCondition =>
  isEmailValue(parsed) ? parsed : checksOf(parsed, at)

function ruleFor(kind: string, values: unknown): ValueRule | undefined {
  if (kind !== "enum") return Object.hasOwn(VALUE_KINDS, kind) ? VALUE_KINDS[kind] : undefined
  const choices = Array.isArray(values) ? values.filter(isEmailValue) : []
  return { fits: (value) => choices.includes(value), wanted: `one of ${choices.map((value) => JSON.stringify(value)).join(", ")}` }
}

/**
 * What is wrong with a condition on a field of `kind`, one of {@link DETAIL_KINDS}, as the end of a
 * sentence that starts with the condition's path.
 */
export function conditionProblem(condition: EmailCondition, kind: string, choices: unknown): string | undefined {
  const checks: EmailChecks & { eq?: EmailValue } = isEmailValue(condition) ? { eq: condition } : condition
  const compared = [checks.eq, checks.neq, ...(checks.in ?? [])].filter(isEmailValue)
  const ordered = [checks.gt, checks.lt].filter(isEmailValue)
  const rule = ruleFor(kind, choices)
  if (rule === undefined) {
    return compared.length + ordered.length === 0 ? undefined : ` can only check \`empty\`, because it is a ${kind} field.`
  }
  if (ordered.length > 0 && !Object.hasOwn(NUMBER_KINDS, kind)) return " uses `gt` or `lt`, which need a number field."
  return [...compared, ...ordered].every(rule.fits) ? undefined : ` must be ${rule.wanted}.`
}
