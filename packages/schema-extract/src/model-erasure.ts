/**
 * A model's `erasure` declaration: which columns say whose row it is, and which hold personal data.
 *
 * The server's erasure routes read the declaration from the manifest key `erasure`, keyed by
 * **table**, and nothing else: a column not named here is never touched by an erase. So a name that
 * cannot be read, or that is not a column of the model, fails the push naming the model and the
 * key. Dropping it would leave personal data in place while the schema says it is covered.
 *
 * Like `cache`, the declaration also rides `annotations.platform.erasure` in the AST, and reaches
 * the server through the manifest because the engine drops platform keys it does not know.
 */
import { keptName } from "@supatype/shared"
import type { ErasureMap, ErasureSpec } from "@supatype/types"
import { astModels, objectAt } from "./ast-read.js"
import { columnFieldsOf } from "./engine-columns.js"
import type { ModelErasureAst } from "./schema-ast-v2.js"

/** The settings an `erasure` block may carry. Any other key is refused. */
export const ERASURE_KEYS = ["tenant", "subject", "subjectFallback", "personal"] as const

/** What the extractor read of an `erasure` block, before it is checked: any part may be missing or unreadable. */
export interface ParsedModelErasure {
  tenant?: string
  subject?: string
  subjectFallback?: string
  personal?: string[]
  /** Keys written but not readable (not a string literal, not a tuple of them) or not a setting at all. */
  unreadable?: string[]
  /** Keys written that are not settings of an `erasure` block. */
  unknown?: string[]
}

/** What the checks need of the model. */
export interface ErasureModelFacts {
  name: string
  fields: Record<string, Record<string, unknown>>
  options: Record<string, unknown>
}

function refuseUnreadable(model: string, parsed: ParsedModelErasure): void {
  const unknown = parsed.unknown?.[0]
  if (unknown !== undefined) {
    throw new Error(
      `Model "${model}": \`erasure.${unknown}\` is not a setting of \`erasure\`. The settings are ${ERASURE_KEYS.join(", ")}.`,
    )
  }
  const unreadable = parsed.unreadable?.[0]
  if (unreadable === undefined) return
  if (unreadable === "erasure") {
    throw new Error(`Model "${model}": \`erasure\` could not be read; it must be an object type such as { tenant: "account"; personal: ["email"] }.`)
  }
  const wanted = unreadable === "personal" ? 'a tuple of column names, such as ["email", "phone"]' : 'a column name written as a string literal, such as "customer_id"'
  throw new Error(`Model "${model}": \`erasure.${unreadable}\` could not be read; it must be ${wanted}.`)
}

function refuseUnknownColumns(model: ErasureModelFacts, parsed: ParsedModelErasure): void {
  const known = new Set([...Object.keys(model.fields), ...Object.keys(columnFieldsOf({ fields: model.fields, options: model.options }))])
  const named: Array<[string, string[]]> = [
    ["tenant", parsed.tenant === undefined ? [] : [parsed.tenant]],
    ["subject", parsed.subject === undefined ? [] : [parsed.subject]],
    ["subjectFallback", parsed.subjectFallback === undefined ? [] : [parsed.subjectFallback]],
    ["personal", parsed.personal ?? []],
  ]
  for (const [setting, names] of named) {
    const missing = names.find((name) => !known.has(name))
    if (missing !== undefined) {
      throw new Error(`Model "${model.name}": \`erasure.${setting}\` names "${missing}", which is not a column of the model.`)
    }
  }
}

function refuseTenantAsPersonal(model: string, parsed: ParsedModelErasure): void {
  if (parsed.tenant !== undefined && parsed.personal?.includes(parsed.tenant) === true) {
    throw new Error(
      `Model "${model}": \`erasure.personal\` lists the tenant column "${parsed.tenant}". Blanking it would leave the row where no erase can find it again.`,
    )
  }
}

/**
 * Check a parsed `erasure` block and return what the AST carries. Absent when the block holds
 * nothing (`erasure: {}`), so no empty entry reaches a manifest.
 */
export function assertErasureIsServable(parsed: ParsedModelErasure, model: ErasureModelFacts): ModelErasureAst | undefined {
  refuseUnreadable(model.name, parsed)
  refuseUnknownColumns(model, parsed)
  refuseTenantAsPersonal(model.name, parsed)
  const personal = [...new Set(parsed.personal ?? [])]
  const columns = [parsed.tenant, parsed.subject, parsed.subjectFallback]
  if (columns.every((column) => column === undefined) && personal.length === 0) return undefined
  return {
    ...(parsed.tenant !== undefined && { tenant: parsed.tenant }),
    ...(parsed.subject !== undefined && { subject: parsed.subject }),
    ...(parsed.subjectFallback !== undefined && { subjectFallback: parsed.subjectFallback }),
    personal,
  }
}

function stringsOf(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : []
}

/**
 * Every model's erasure declaration, keyed by table name. A model that declared nothing is absent,
 * so the server has no entry and an erase leaves the table alone.
 */
export function manifestErasure(ast: unknown): ErasureMap {
  const out: ErasureMap = {}
  for (const model of astModels(ast)) {
    const table = objectAt(model, "annotations", "db")?.["tableName"]
    const erasure = objectAt(model, "annotations", "platform", "erasure")
    if (typeof table !== "string" || table.length === 0 || erasure === undefined) continue
    const entry: ErasureSpec = { personal: stringsOf(erasure["personal"]) }
    if (typeof erasure["tenant"] === "string") entry.tenant = erasure["tenant"]
    if (typeof erasure["subject"] === "string") entry.subject = erasure["subject"]
    if (typeof erasure["subjectFallback"] === "string") entry.subjectFallback = erasure["subjectFallback"]
    out[keptName(table)] = entry
  }
  return out
}
