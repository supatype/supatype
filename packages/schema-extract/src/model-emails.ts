/**
 * A model's `emails` declaration: which email is sent when a record is created or changed, who gets
 * it and which fields its design may use.
 *
 * The server reads the declaration from the manifest key `emails`, keyed by table as Postgres keeps
 * the name, then by project-unique email name. A declaration that cannot be honoured, or that would
 * put a field with a read rule in front of people who may not read it, fails the push by name.
 *
 * Checked in two passes: {@link assertEmailsAreDeclared} judges what one block says, and
 * {@link assertEmailFieldsAreServable} judges the fields it names once every model's relation
 * columns are known.
 */
import { columnFieldsOf, foreignKeyColumns, isOneOf, keptName, type EmailMap, type ManifestEmailEntry } from "@supatype/shared"
import { envReferenceName } from "@supatype/types"
import { astModels, objectAt } from "./ast-read.js"
import { assertDeclaredNamesAreUnique, DECLARATION_NAME } from "./declared-names.js"
import { modelHookColumns } from "./hook-columns.js"
import type { ExtractedSchemaAstV2, ModelEmailAst, ModelEmailsAst } from "./schema-ast-v2.js"

export const EMAIL_EVENTS = ["create", "update"] as const
export type EmailEvent = (typeof EMAIL_EVENTS)[number]
export type EmailValue = string | number | boolean

export const EMAIL_KEYS = ["on", "to", "when", "details", "privateDetails"] as const
export type EmailKey = (typeof EMAIL_KEYS)[number]

/** What the extractor read of one email, before it is checked. */
export interface ParsedModelEmail {
  on?: string[]
  to?: string
  when?: Record<string, EmailValue>
  details?: string[]
  privateDetails?: string[]
  unreadable?: string[]
  unknown?: string[]
}

/** What the extractor read of a model's whole `emails` block. */
export interface ParsedModelEmails {
  entries?: Record<string, ParsedModelEmail>
  unreadable?: string[]
}

type Model = ExtractedSchemaAstV2["models"][number]
type Fields = Record<string, Record<string, unknown>>

/** The field kinds that read as one value in an email. */
const DETAIL_KINDS: ReadonlySet<string> = new Set([
  "text", "email", "url", "slug", "color", "ip", "cidr", "macaddr", "uuid", "enum", "boolean",
  "integer", "smallInt", "bigInt", "float", "serial", "bigSerial", "decimal", "money",
  "datetime", "timestamp", "date", "interval",
])

const WANTED: Record<EmailKey, string> = {
  on: 'a tuple of events such as ["create", "update"]',
  to: 'an Email field name or an env("NAME") reference',
  when: 'an object of field names to literal values, such as { status: "confirmed" }',
  details: 'a tuple of field names such as ["name", "date"]',
  privateDetails: 'a tuple of field names such as ["note"]',
}

export const isEmailKey = isOneOf(EMAIL_KEYS)
const isEmailEvent = (value: string): value is EmailEvent => (EMAIL_EVENTS as readonly string[]).includes(value)
const isEmailValue = (value: unknown): value is EmailValue =>
  typeof value === "string" || typeof value === "number" || typeof value === "boolean"

const at = (model: string, path: string): string => `Model "${model}": \`emails.${path}\``

function refuseUnreadable(model: string, parsed: ParsedModelEmails): void {
  if (parsed.unreadable !== undefined) {
    throw new Error(`Model "${model}": \`emails\` could not be read; it must be an object of email name to { on, to }.`)
  }
  for (const [name, entry] of Object.entries(parsed.entries ?? {})) {
    const unknown = entry.unknown?.[0]
    if (unknown !== undefined) {
      throw new Error(`${at(model, `${name}.${unknown}`)} is not a setting of an email. The settings are ${EMAIL_KEYS.join(", ")}.`)
    }
    const unreadable = entry.unreadable?.[0]
    if (unreadable !== undefined) {
      const wanted = isEmailKey(unreadable) ? WANTED[unreadable] : "a literal"
      throw new Error(`${at(model, `${name}.${unreadable}`)} could not be read; it must be ${wanted}.`)
    }
  }
}

function refuseRepeats(model: string, path: string, names: readonly string[]): void {
  const twice = names.find((name, index) => names.indexOf(name) !== index)
  if (twice !== undefined) throw new Error(`${at(model, path)} names "${twice}" more than once.`)
}

function checkedEvents(model: string, name: string, events: string[] | undefined): EmailEvent[] {
  const wanted = EMAIL_EVENTS.join(", ")
  if (events === undefined || events.length === 0) {
    throw new Error(`${at(model, `${name}.on`)} must name at least one of ${wanted}.`)
  }
  refuseRepeats(model, `${name}.on`, events)
  const wrong = events.find((event) => !isEmailEvent(event))
  if (wrong !== undefined) throw new Error(`${at(model, `${name}.on`)} names "${wrong}", which is not one of ${wanted}.`)
  return events.filter(isEmailEvent)
}

function checkedRecipient(model: string, name: string, to: string | undefined): string {
  // `env(...)` that names no variable is a mistake in the reference, not a field called that.
  const badEnv = to?.startsWith("env(") === true && envReferenceName(to) === undefined
  if (to === undefined || to === "" || badEnv) {
    throw new Error(`${at(model, `${name}.to`)} must be ${WANTED.to}.`)
  }
  return to
}

function assertEntry(model: string, name: string, entry: ParsedModelEmail): ModelEmailAst {
  if (!DECLARATION_NAME.test(name)) {
    throw new Error(`${at(model, name)} is not an email name: letters, digits, "-" and "_", starting with a letter, at most 64 characters.`)
  }
  const on = checkedEvents(model, name, entry.on)
  const to = checkedRecipient(model, name, entry.to)
  if (entry.when !== undefined && Object.keys(entry.when).length === 0) {
    throw new Error(`${at(model, `${name}.when`)} is empty. Name a field and its value, or remove it.`)
  }
  refuseRepeats(model, `${name}.details`, entry.details ?? [])
  refuseRepeats(model, `${name}.privateDetails`, entry.privateDetails ?? [])
  return {
    on,
    to,
    ...(entry.when !== undefined && { when: entry.when }),
    ...(entry.details !== undefined && { details: entry.details }),
    ...(entry.privateDetails !== undefined && { privateDetails: entry.privateDetails }),
  }
}

/** Check what a parsed `emails` block says and return what the AST carries. Absent when none was written. */
export function assertEmailsAreDeclared(parsed: ParsedModelEmails | undefined, model: string): ModelEmailsAst | undefined {
  if (parsed === undefined) return undefined
  refuseUnreadable(model, parsed)
  const entries = parsed.entries ?? {}
  const names = Object.keys(entries).sort()
  if (names.length === 0) throw new Error(`Model "${model}": \`emails\` names no email. Add one, or remove the block.`)
  return Object.fromEntries(names.map((name) => [name, assertEntry(model, name, entries[name]!)]))
}

/** What the field checks of one email need. */
interface EmailFacts {
  model: string
  name: string
  columns: Fields
  /** The columns a field `read` rule hides, as Postgres keeps them. */
  restricted: ReadonlySet<string>
  email: ModelEmailAst
}

/**
 * The columns with a field `read` rule. A rule written on a relation (`author` or `author_id`) also
 * hides the columns that relation is stored in, which a declared field may be.
 */
function restrictedColumns(model: Model): Set<string> {
  const rules = objectAt(model, "annotations", "platform", "access", "fields") ?? {}
  const restricted = new Set(modelHookColumns(model).restrictedColumns.map(keptName))
  for (const [key, rule] of Object.entries(rules)) {
    const relation = model.fields[key.replace(/_id$/, "")]
    if (objectAt(rule)?.["read"] === undefined || relation?.["kind"] !== "relation") continue
    for (const column of foreignKeyColumns(key.replace(/_id$/, ""), relation)) restricted.add(column)
  }
  return restricted
}

function fieldOf(facts: EmailFacts, setting: string, field: string): Record<string, unknown> {
  const meta = Object.hasOwn(facts.columns, field) ? facts.columns[field] : undefined
  if (meta === undefined) {
    throw new Error(`${at(facts.model, `${facts.name}.${setting}`)} names "${field}", which is not a field of the model.`)
  }
  return meta
}

function kindOf(meta: Record<string, unknown>): string {
  return meta["localized"] === true ? "localized" : String(meta["kind"])
}

function refuseKind(facts: EmailFacts, setting: string, field: string, kind: string): never {
  throw new Error(
    `${at(facts.model, `${facts.name}.${setting}`)} names "${field}", which is a ${kind} field. An email can use text, numbers, true or false, choices, ids and dates.`,
  )
}

function refuseHidden(facts: EmailFacts, setting: string, field: string): void {
  if (!facts.restricted.has(keptName(field)) || facts.email.privateDetails?.includes(field) === true) return
  throw new Error(
    `${at(facts.model, `${facts.name}.${setting}`)} names "${field}", which has a read rule. People who edit the design may not be allowed to read it; add "${field}" to \`privateDetails\` to use it anyway.`,
  )
}

function checkRecipient(facts: EmailFacts): void {
  if (envReferenceName(facts.email.to) !== undefined) return
  const kind = kindOf(fieldOf(facts, "to", facts.email.to))
  if (kind !== "email") {
    throw new Error(`${at(facts.model, `${facts.name}.to`)} names "${facts.email.to}", which is not an Email field.`)
  }
}

function checkDetails(facts: EmailFacts): void {
  for (const field of facts.email.details ?? []) {
    const kind = kindOf(fieldOf(facts, "details", field))
    if (!DETAIL_KINDS.has(kind)) refuseKind(facts, "details", field, kind)
    refuseHidden(facts, "details", field)
  }
}

const isString = (value: EmailValue): boolean => typeof value === "string"
const isWhole = (value: EmailValue): boolean => Number.isSafeInteger(value)
const isStringOrNumber = (value: EmailValue): boolean => typeof value === "string" || Number.isFinite(value)

const TEXT_VALUE = { fits: isString, wanted: "a string" }
const WHOLE_VALUE = { fits: isWhole, wanted: "a whole number" }
const EXACT_VALUE = { fits: isStringOrNumber, wanted: "a string or a number" }

/** The kinds `when` can compare, and the value each takes. Times are left out: equality on them never matches in practice. */
const WHEN_VALUES: Record<string, { fits: (value: EmailValue) => boolean; wanted: string }> = {
  text: TEXT_VALUE, email: TEXT_VALUE, url: TEXT_VALUE, slug: TEXT_VALUE, color: TEXT_VALUE,
  ip: TEXT_VALUE, cidr: TEXT_VALUE, macaddr: TEXT_VALUE, uuid: TEXT_VALUE,
  integer: WHOLE_VALUE, smallInt: WHOLE_VALUE, serial: WHOLE_VALUE,
  bigInt: EXACT_VALUE, bigSerial: EXACT_VALUE, decimal: EXACT_VALUE, money: EXACT_VALUE,
  float: { fits: (value) => Number.isFinite(value), wanted: "a number" },
  boolean: { fits: (value) => typeof value === "boolean", wanted: "true or false" },
}

function valueRule(meta: Record<string, unknown>): { fits: (value: EmailValue) => boolean; wanted: string } | undefined {
  const kind = kindOf(meta)
  if (kind !== "enum") return WHEN_VALUES[kind]
  const values = Array.isArray(meta["values"]) ? meta["values"].filter(isEmailValue) : []
  return {
    fits: (value) => values.includes(value),
    wanted: `one of ${values.map((value) => JSON.stringify(value)).join(", ")}`,
  }
}

function checkWhen(facts: EmailFacts): void {
  for (const [field, value] of Object.entries(facts.email.when ?? {})) {
    const meta = fieldOf(facts, "when", field)
    const rule = valueRule(meta)
    if (rule === undefined) refuseKind(facts, "when", field, kindOf(meta))
    if (!rule.fits(value)) throw new Error(`${at(facts.model, `${facts.name}.when.${field}`)} must be ${rule.wanted}.`)
    refuseHidden(facts, "when", field)
  }
}

function checkPrivateDetails(facts: EmailFacts): void {
  const { details = [], when = {}, privateDetails = [] } = facts.email
  for (const field of privateDetails) {
    fieldOf(facts, "privateDetails", field)
    if (details.includes(field) || Object.hasOwn(when, field)) continue
    throw new Error(`${at(facts.model, `${facts.name}.privateDetails`)} names "${field}", which is in neither \`details\` nor \`when\`.`)
  }
}

/** Refuse a repeated email name, and any email naming a field it cannot use. Runs once relation columns are settled. */
export function assertEmailFieldsAreServable(ast: { models: Model[] }): void {
  assertDeclaredNamesAreUnique(ast.models, "emails", "Emails")
  for (const model of ast.models) {
    const emails = model.annotations.platform.emails
    if (emails === undefined) continue
    const columns = columnFieldsOf({ fields: model.fields, options: model.options })
    const restricted = restrictedColumns(model)
    for (const [name, email] of Object.entries(emails)) {
      const facts = { model: model.name, name, columns, restricted, email }
      checkRecipient(facts)
      checkDetails(facts)
      checkWhen(facts)
      checkPrivateDetails(facts)
    }
  }
}

/** Every declared email name, sorted: what the AST tells the engine. */
export function declaredEmailNames(models: readonly Model[]): string[] {
  return models.flatMap((model) => Object.keys(model.annotations.platform.emails ?? {})).sort()
}

const stringList = (value: unknown): string[] =>
  Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : []

function manifestEntry(model: string, raw: unknown): ManifestEmailEntry | undefined {
  const value = objectAt(raw)
  const to = value?.["to"]
  const events = stringList(value?.["on"]).filter(isEmailEvent)
  if (value === undefined || typeof to !== "string" || events.length === 0) return undefined
  const env = envReferenceName(to)
  const when = Object.entries(objectAt(value, "when") ?? {}).flatMap(([field, wanted]) =>
    isEmailValue(wanted) ? [[keptName(field), wanted] as const] : [],
  )
  return {
    model,
    events,
    ...(when.length > 0 && { when: Object.fromEntries(when) }),
    to: env === undefined ? { column: keptName(to) } : { env },
    details: Object.fromEntries(stringList(value["details"]).map((field) => [field, keptName(field)])),
  }
}

/** The manifest's `emails` map for the extracted AST, keyed by table then email name. */
export function manifestEmails(ast: unknown): EmailMap {
  const out: EmailMap = {}
  for (const model of astModels(ast)) {
    const table = objectAt(model, "annotations", "db")?.["tableName"]
    const declared = objectAt(model, "annotations", "platform", "emails")
    const modelName = model["name"]
    if (typeof table !== "string" || table.length === 0 || typeof modelName !== "string" || declared === undefined) continue
    const entries = Object.entries(declared).flatMap(([name, raw]) => {
      const entry = manifestEntry(modelName, raw)
      return entry === undefined ? [] : [[name, entry] as const]
    })
    if (entries.length > 0) out[keptName(table)] = Object.fromEntries(entries)
  }
  return out
}

/** Every environment variable an email's recipient names, de-duplicated and sorted. */
export function emailSecretNames(ast: unknown): string[] {
  const names = new Set<string>()
  for (const entries of Object.values(manifestEmails(ast))) {
    for (const entry of Object.values(entries)) {
      if ("env" in entry.to) names.add(entry.to.env)
    }
  }
  return [...names].sort()
}
