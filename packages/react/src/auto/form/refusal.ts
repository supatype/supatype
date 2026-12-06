import type { SupatypeError } from "@supatype/client"
import type { ModelFieldDetails } from "@supatype/common/model-details"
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

type Explainer = (error: SupatypeError, fields: readonly ModelFieldDetails[]) => Finding | undefined

const UNIQUE_VIOLATION = "23505"
const NOT_NULL_VIOLATION = "23502"
const CHECK_VIOLATION = "23514"
const FOREIGN_KEY_VIOLATION = "23503"

/** A column name as Postgres words it: bare, or double-quoted with `""` for a quote. */
function unquoteColumn(raw: string): string {
  const name = raw.trim()
  return name.startsWith('"') && name.endsWith('"') ? name.slice(1, -1).replace(/""/g, '"') : name
}

/** The field a column belongs to: the field of that name, or the belongs-to link stored in that column. */
function fieldOfColumn(fields: readonly ModelFieldDetails[], column: string | undefined): ModelFieldDetails | undefined {
  if (column === undefined) return undefined
  return fields.find((f) => f.name === column) ?? fields.find((f) => foreignKeyColumn(f) === column)
}

/** The columns a detail line's `Key (a, b)=(...)` names. */
function keyColumns(details: string | undefined): string[] {
  const list = /Key \(([^)]+)\)=/.exec(details ?? "")?.[1]
  return list === undefined ? [] : list.split(",").map(unquoteColumn)
}

const notNull: Explainer = (error, fields) => {
  const quoted = /column ("(?:[^"]|"")+")/.exec(error.message)?.[1]
  const field = fieldOfColumn(fields, quoted === undefined ? undefined : unquoteColumn(quoted))
  return field === undefined ? undefined : { field, words: "is required" }
}

const unique: Explainer = (error, fields) => {
  const columns = keyColumns(error.details)
  const field = columns.length === 1 ? fieldOfColumn(fields, columns[0]) : undefined
  return field === undefined ? undefined : { field, words: "is already used by another record" }
}

/** A check constraint is named for its table and column: `post_rating_check`. The field whose name it holds is the one. */
const check: Explainer = (error, fields) => {
  const constraint = /check constraint "([^"]+)"/.exec(error.message)?.[1] ?? ""
  const named = fields
    .filter((f) => constraint.split("_").includes(f.name))
    .sort((a, b) => b.name.length - a.name.length)[0]
  return named === undefined ? undefined : { field: named, words: "is not an allowed value" }
}

const foreignKey: Explainer = (error, fields) => {
  const field = fieldOfColumn(fields, keyColumns(error.details)[0])
  const target = /is not present in table "([^"]+)"/.exec(error.details ?? "")?.[1]
  return field === undefined || target === undefined ? undefined : { field, words: `points to a ${target} that does not exist` }
}

const BY_CODE: Record<string, Explainer> = {
  [NOT_NULL_VIOLATION]: notNull,
  [UNIQUE_VIOLATION]: unique,
  [CHECK_VIOLATION]: check,
  [FOREIGN_KEY_VIOLATION]: foreignKey,
}

const BY_WORDING: ReadonlyArray<readonly [RegExp, Explainer]> = [
  [/violates not-null constraint/, notNull],
  [/violates unique constraint/, unique],
  [/violates check constraint/, check],
  [/violates foreign key constraint/, foreignKey],
]

function explainerFor(error: SupatypeError): Explainer | undefined {
  const coded = error.code === undefined ? undefined : BY_CODE[error.code]
  return coded ?? BY_WORDING.find(([pattern]) => pattern.test(error.message))?.[1]
}

/** What a refused save puts on the form, and under which field. */
export function refusalOf(error: SupatypeError, fields: readonly ModelFieldDetails[]): Refusal {
  // A field validator's refusal arrives already in the project's own words, about the field it names.
  const named = error.field === undefined ? undefined : fieldOfColumn(fields, error.field)
  if (named !== undefined) return { message: error.message, fieldErrors: { [named.name]: error.message } }
  const found = explainerFor(error)?.(error, fields)
  return { message: error.message, fieldErrors: found === undefined ? {} : { [found.field.name]: found.words } }
}
