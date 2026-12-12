import { isWriteRuleRefusal, PostgrestErrorCodes, type SupatypeError, type WriteRuleCode } from "@supatype/client"
import type { ModelDetails, ModelFieldDetails } from "@supatype/common/model-details"
import { foreignKeyColumn } from "../inputs/hooks/use-models.js"

/**
 * A save the server refused, in the words a form shows. The form-level message is the server's own.
 * Beside a field goes a short plain sentence when the answer names the field: by the field the
 * server reports, or by the column its SQLSTATE or its wording points at.
 */

/** What a refused save puts on the form. */
export interface Refusal {
  /** The server's message, for the form as a whole. */
  message: string
  /** The sentence under each field the refusal names, by field name. */
  fieldErrors: Record<string, string>
}

/** The field a refusal is about and the words to put under it. */
interface Finding {
  field: ModelFieldDetails
  words: string
}

type Explain = (error: SupatypeError, model: ModelDetails) => Finding | undefined

/** One kind of refusal: told apart by its SQLSTATE, or by its wording when the code did not travel. */
interface Kind {
  code: string
  pattern: RegExp
  explain: Explain
}

/** A column name as Postgres words it: bare, or double-quoted with `""` for a quote. */
function unquoteColumn(raw: string): string {
  const name = raw.trim()
  return name.startsWith('"') && name.endsWith('"') ? name.slice(1, -1).replace(/""/g, '"') : name
}

/** The field a column belongs to: the field of that name, or the belongs-to link stored in that column. */
function fieldOfColumn(model: ModelDetails, column: string | undefined): ModelFieldDetails | undefined {
  if (column === undefined) return undefined
  return model.fields.find((f) => f.name === column) ?? model.fields.find((f) => foreignKeyColumn(f) === column)
}

/** The columns a detail line's `Key (a, b)=(...)` names. */
function keyColumns(details: string | undefined): string[] {
  const list = /Key \(([^)]+)\)=/.exec(details ?? "")?.[1]
  return list === undefined ? [] : list.split(",").map(unquoteColumn)
}

const notNull: Explain = (error, model) => {
  const quoted = /column ("(?:[^"]|"")+")/.exec(error.message)?.[1]
  const field = fieldOfColumn(model, quoted === undefined ? undefined : unquoteColumn(quoted))
  return field === undefined ? undefined : { field, words: "is required" }
}

const unique: Explain = (error, model) => {
  const columns = keyColumns(error.details)
  const field = columns.length === 1 ? fieldOfColumn(model, columns[0]) : undefined
  return field === undefined ? undefined : { field, words: "is already used by another record" }
}

/** The part of a check constraint's name that says which column it is about: not the table before it or `check` after it. */
function constraintSubject(constraint: string, table: string): string {
  const withoutTable = constraint.startsWith(`${table}_`) ? constraint.slice(table.length + 1) : constraint
  return withoutTable.replace(/_check$/, "")
}

/** True when `name` is the whole of `subject`, or whole underscore-bounded words of it. */
function isWholeRun(subject: string, name: string): boolean {
  return `_${subject}_`.includes(`_${name}_`)
}

const check: Explain = (error, model) => {
  const constraint = /check constraint "([^"]+)"/.exec(error.message)?.[1] ?? ""
  const subject = constraintSubject(constraint, model.tableName)
  const named = [...model.fields].sort((a, b) => b.name.length - a.name.length).find((f) => isWholeRun(subject, f.name))
  return named === undefined ? undefined : { field: named, words: "is not an allowed value" }
}

const foreignKey: Explain = (error, model) => {
  const field = fieldOfColumn(model, keyColumns(error.details)[0])
  const target = /is not present in table "([^"]+)"/.exec(error.details ?? "")?.[1]
  return field === undefined || target === undefined ? undefined : { field, words: `points to a ${target} that does not exist` }
}

const KINDS: readonly Kind[] = [
  { code: PostgrestErrorCodes.NOT_NULL_VIOLATION, pattern: /violates not-null constraint/, explain: notNull },
  { code: PostgrestErrorCodes.UNIQUE_VIOLATION, pattern: /violates unique constraint/, explain: unique },
  { code: PostgrestErrorCodes.CHECK_VIOLATION, pattern: /violates check constraint/, explain: check },
  { code: PostgrestErrorCodes.FK_VIOLATION, pattern: /violates foreign key constraint/, explain: foreignKey },
]

function kindOf(error: SupatypeError): Kind | undefined {
  return KINDS.find((k) => k.code === error.code) ?? KINDS.find((k) => k.pattern.test(error.message))
}

/** What each write rule's refusal says of the field it names, as a phrase to follow the field's name. */
const RULE_WORDS: Readonly<Record<Exclude<WriteRuleCode, "record_not_visible">, string>> = {
  immutable_column: "cannot be changed once the record exists",
  inherit_mismatch: "must match the record it belongs to",
  parent_not_visible: "points to a record that does not exist or that you cannot see",
}

const RECORD_NOT_VISIBLE = "This record does not exist, or you cannot read it."

/** The phrase a write rule's refusal puts under the field it names, or undefined for a refusal that names no field. */
export function ruleWordsOf(error: SupatypeError): string | undefined {
  const code = isWriteRuleRefusal(error) ? error.code : undefined
  return code === undefined || code === "record_not_visible" ? undefined : RULE_WORDS[code]
}

/** A write rule's refusal in plain words: under its field when it names one, else on the form alone. */
function ruleRefusal(error: SupatypeError, model: ModelDetails): Refusal {
  const words = ruleWordsOf(error)
  const named = error.field === undefined ? undefined : fieldOfColumn(model, error.field)
  if (words === undefined || named === undefined) return { message: error.code === "record_not_visible" ? RECORD_NOT_VISIBLE : error.message, fieldErrors: {} }
  return { message: `${named.label} ${words}.`, fieldErrors: { [named.name]: words } }
}

/** What a refused save puts on the form, and under which field. */
export function refusalOf(error: SupatypeError, model: ModelDetails): Refusal {
  if (isWriteRuleRefusal(error)) return ruleRefusal(error, model)
  // A field validator's refusal arrives already in the project's own words, about the field it names.
  const named = error.field === undefined ? undefined : fieldOfColumn(model, error.field)
  if (named !== undefined) return { message: error.message, fieldErrors: { [named.name]: error.message } }
  const found = kindOf(error)?.explain(error, model)
  return { message: error.message, fieldErrors: found === undefined ? {} : { [found.field.name]: found.words } }
}
