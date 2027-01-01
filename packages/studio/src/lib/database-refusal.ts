import type { FieldConfig } from "../config.js"
import { SQLSTATE, sqlstateInMessage, sqlstateOf, unquoteColumn } from "./database-error.js"
import { countOf } from "@supatype/shared/model-labels"
import { linkColumns } from "./relation-link.js"
import { escapeRegExp } from "./utils.js"
import { widgetFor } from "./widget-input.js"

/**
 * A refused write in an editor's words, on the field it is about where the answer names one.
 *
 * Postgres words a refusal for whoever wrote the schema: `null value in column "slug" of relation
 * "speaker" violates not-null constraint`. Somebody saving a speaker needs "Slug is required" under
 * the slug input. Each kind of refusal a save can meet is told apart by its SQLSTATE, or by its
 * wording when no code travelled with it, and said plainly.
 * The server's own text is kept as `details`, behind a toggle, for whoever has to look further.
 *
 * A hook's refusal is already written for the person saving, so it is shown as it came. It is told
 * from a database error by what it lacks: see `isOwnWords`.
 */

/** A write the server refused: its message, and what came with it. */
export interface RefusalInput {
  message: string
  /** The field it is about, when the server named one. */
  field?: string | undefined
  /** The SQLSTATE, when the server sent one, or a hook's own code. */
  code?: string | undefined
  /** Postgres's detail line, which names the columns of a unique violation. */
  details?: string | undefined
  hint?: string | undefined
  /** The HTTP status of the answer; absent when the write never got one. */
  status?: number | undefined
}

/** How a refusal is shown: the field and the words under it, the banner, and the raw text. */
export interface Explained {
  field: string | null
  message: string | null
  banner: string
  details: string | null
}

/** What an explainer found: the field it blames, if any, and the words. */
interface Finding {
  field?: FieldConfig | undefined
  /** Under the input, following the field's label. Required when `field` is set. */
  message?: string | undefined
  /** The banner when no field is blamed. */
  banner?: string | undefined
}

interface Refusal {
  error: RefusalInput
  fields: readonly FieldConfig[]
  values: Record<string, unknown>
}

type Explainer = (refusal: Refusal) => Finding

const FALLBACK = "The database refused this change."

function fieldNamed(fields: readonly FieldConfig[], column: string | undefined): FieldConfig | undefined {
  if (column === undefined) return undefined
  return fields.find((f) => f.name === column) ?? fields.find((f) => linkColumns(f).includes(column))
}

/** The relation whose link runs through any of `columns`: a foreign key violation is about the whole link. */
function relationFor(fields: readonly FieldConfig[], columns: readonly string[]): FieldConfig | undefined {
  return fields.find((f) => linkColumns(f).some((column) => columns.includes(column)))
}

/** The columns a detail line's `Key (a, b)=(...)` names. */
function keyColumns(details: string | undefined): string[] {
  const list = /Key \(([^)]+)\)=/.exec(details ?? "")?.[1]
  return list === undefined ? [] : list.split(",").map(unquoteColumn)
}

const notNull: Explainer = ({ error, fields }) => {
  const quoted = /column ("(?:[^"]|"")+")/.exec(error.message)?.[1]
  const column = quoted === undefined ? undefined : unquoteColumn(quoted)
  const field = fieldNamed(fields, column)
  if (field !== undefined) return { field, message: "is required" }
  return { banner: column === undefined ? "A required field is empty." : `${column} is required.` }
}

const unique: Explainer = ({ error, fields }) => {
  const columns = keyColumns(error.details)
  const [only] = columns
  const field = columns.length === 1 ? fieldNamed(fields, only) : undefined
  if (field !== undefined) return { field, message: "is already used by another record" }
  if (columns.length > 1) return { banner: `Another record already has the same ${columns.join(", ")}.` }
  return { banner: "Another record already has one of these values." }
}

/** A constraint's name less its table's: `speaker_rating_check` on `speaker` is `rating_check`. */
function constraintOwnName(message: string, kind: string): string {
  const constraint = new RegExp(`${kind} constraint "([^"]+)"`).exec(message)?.[1] ?? ""
  const table = /relation "([^"]+)"/.exec(message)?.[1]
  return table !== undefined && constraint.startsWith(`${table}_`) ? constraint.slice(table.length + 1) : constraint
}

const check: Explainer = ({ error, fields }) => {
  const constraint = constraintOwnName(error.message, "check")
  const named = fields
    .filter((f) => new RegExp(`(^|_)${escapeRegExp(f.name)}(_|$)`).test(constraint))
    .sort((a, b) => b.name.length - a.name.length)[0]
  if (named !== undefined) return { field: named, message: "is not an allowed value" }
  return { banner: "A value breaks a rule the database holds for this record." }
}

const foreignKey: Explainer = ({ error, fields }) => {
  const details = error.details ?? ""
  const user = /still referenced from table "([^"]+)"/.exec(details)?.[1]
  if (user !== undefined) return { banner: `This record is still used by a ${user}, so it cannot be removed or changed.` }
  const target = /is not present in table "([^"]+)"/.exec(details)?.[1] ?? "record"
  const columns = keyColumns(details)
  const field = relationFor(fields, columns) ?? fieldNamed(fields, columns[0])
  if (field !== undefined) return { field, message: `points to a ${target} that does not exist` }
  return { banner: `A linked ${target} does not exist.` }
}

/** The one field holding exactly `raw`, as the form sent it. */
function fieldHolding(fields: readonly FieldConfig[], values: Record<string, unknown>, raw: string): FieldConfig | undefined {
  const holders = fields.filter((f) => {
    const value = values[f.name]
    return (typeof value === "string" || typeof value === "number") && String(value) === raw
  })
  return holders.length === 1 ? holders[0] : undefined
}

const invalidInput: Explainer = ({ error, fields, values }) => {
  const parsed = /invalid input (?:syntax|value) for (?:type|enum) ([^:]+): "(.*)"/.exec(error.message)
  const type = parsed?.[1] ?? "value"
  const raw = parsed?.[2] ?? ""
  const field = fieldHolding(fields, values, raw)
  if (field !== undefined) return { field, message: `is not a valid ${type}` }
  return { banner: parsed === null ? "A value is not in a form the database can read." : `"${raw}" is not a valid ${type}.` }
}

const tooLong: Explainer = ({ error, fields, values }) => {
  const limit = Number(/\((\d+)\)/.exec(error.message)?.[1] ?? Number.NaN)
  if (Number.isNaN(limit)) return { banner: "A value is longer than the database allows." }
  const long = fields.filter((f) => {
    const value = values[f.name]
    return typeof value === "string" && value.length > limit
  })
  const [only] = long
  if (long.length === 1 && only !== undefined) return { field: only, message: `must be ${countOf(limit, "character")} or fewer` }
  return { banner: `A value is longer than the database allows (${countOf(limit, "character")}).` }
}

/**
 * A privilege refusal, said as whichever rule made it: a row rule (row level security), a field
 * rule on one column, placed on that field, or otherwise the caller's access to the table.
 */
const permission: Explainer = ({ error, fields }) => {
  if (/row-level security/.test(error.message)) return { banner: "This change isn't allowed by the project's row rules." }
  const field = fieldNamed(fields, /permission denied for column "?([^"\s]+)"?/.exec(error.message)?.[1])
  if (field !== undefined) return { field, message: "can't be changed: its field rule doesn't allow it" }
  return { banner: "You do not have permission to make this change." }
}

/**
 * A Studio edit to a column the database or the record's creator sets (an owner field, a database-made
 * key, `created_at`). The database's trigger and the gateway's older check word it the same way:
 * `Studio cannot change a, b on "table": ...`. One named field gets the words under its input;
 * several keep the server's own sentence, which already names them.
 */
const studioProtected: Explainer = ({ error, fields }) => {
  const field = onlyChangedField(fields, error.message, /^Studio cannot change (.+?) on "/)
  if (field !== undefined) return { field, message: "can't be changed in Studio: the database or the record's creator sets it" }
  return { banner: error.message }
}

/**
 * The one form field a "cannot change a, b on" refusal names, or undefined when it names none, no
 * field of the form, or several. `pattern` captures the comma-separated column list.
 */
function onlyChangedField(fields: readonly FieldConfig[], message: string, pattern: RegExp): FieldConfig | undefined {
  const columns = pattern.exec(message)?.[1]?.split(", ") ?? []
  return columns.length === 1 ? fieldNamed(fields, columns[0]) : undefined
}

/**
 * An update that changes a typed key, which the database refuses from every writer:
 * `Cannot change a, b on "table": it is the record's key`. A key is fixed for the life of the record,
 * so the way forward is a new one. One named field gets the words under its input; several keep
 * the server's own sentence, which already names them.
 */
const keyGuard: Explainer = ({ error, fields }) => {
  const field = onlyChangedField(fields, error.message, /^Cannot change (.+?) on "/)
  if (field !== undefined) return { field, message: "can't be changed: it is the record's key. Create a new record instead" }
  return { banner: error.message }
}

/** The Studio proxy refusing the caller's Studio role, or a service-role-only upstream refusing them. */
const studioRole: Explainer = () => ({ banner: "This change isn't allowed by your Studio role." })

const GEOMETRY_MESSAGE = "is not a point the database can read. Enter a latitude and a longitude."

/** A PostGIS parse failure, a 500 with no code of its own, can only be about a point field. */
const geometry: Explainer = ({ fields, values }) => {
  const points = fields.filter((f) => widgetFor(f, values[f.name]) === "geopoint")
  const [only] = points
  return points.length === 1 && only !== undefined ? { field: only, message: GEOMETRY_MESSAGE } : {}
}

const BY_CODE: Record<string, Explainer> = {
  [SQLSTATE.notNullViolation]: notNull,
  [SQLSTATE.uniqueViolation]: unique,
  "23514": check,
  "23503": foreignKey,
  "22P02": invalidInput,
  "22007": invalidInput,
  "22001": tooLong,
  [SQLSTATE.insufficientPrivilege]: permission,
}

type Wording = ReadonlyArray<readonly [RegExp, Explainer]>

/** The Studio gateway's own refusals, which carry no code and are worded here all the same. */
const GATEWAY_WORDING: Wording = [
  [/^Studio cannot change /, studioProtected],
  [/^Cannot change .+ on ".+": it is the record's key/, keyGuard],
  [/^Studio role "|service_role required/, studioRole],
]

const BY_WORDING: Wording = [
  [/violates not-null constraint/, notNull],
  [/violates unique constraint/, unique],
  [/violates check constraint/, check],
  [/violates foreign key constraint/, foreignKey],
  [/invalid input (?:syntax|value) for/, invalidInput],
  [/value too long for type/, tooLong],
  ...GATEWAY_WORDING,
  [/permission denied|not permitted|row-level security/, permission],
  [/invalid geometry/i, geometry],
]

/** A PostgREST error code. Not the `PGRST<status>` the client makes up for an answer with no code. */
const POSTGREST_CODE = /^PGRST(?:\d{3}|X\d{2})$/

/** What the client says for an answer that had no words, such as a proxy's error page. */
const NO_WORDS: ReadonlySet<string> = new Set(["Error", "Request failed", "PostgREST error"])

/**
 * Whether a refusal is in words meant for the person saving: a hook's, or the server's own. That is
 * a 4xx with a message and nothing a database error carries: no SQLSTATE or PostgREST code (a
 * hook's own `code` is neither), no detail line and no hint. Anything else may be raw SQL text.
 */
function isOwnWords({ status, code, details, hint, message }: RefusalInput): boolean {
  if (status === undefined || status < 400 || status >= 500) return false
  if (details || hint || NO_WORDS.has(message) || sqlstateInMessage(message) !== null) return false
  if (code === undefined || code === `PGRST${status}`) return true
  return sqlstateOf({ code }) === null && !POSTGREST_CODE.test(code)
}

function wordedBy(wording: Wording, message: string): Explainer | undefined {
  return wording.find(([pattern]) => pattern.test(message))?.[1]
}

function explainerFor(error: RefusalInput): Explainer | undefined {
  if (isOwnWords(error)) return wordedBy(GATEWAY_WORDING, error.message)
  const code = error.code ?? sqlstateInMessage(error.message) ?? undefined
  const coded = code === undefined ? undefined : BY_CODE[code]
  return coded ?? wordedBy(BY_WORDING, error.message)
}

/** The server's own text, kept for the details toggle. */
function rawText(error: RefusalInput): string {
  return [error.message, error.details, error.hint].filter((part) => part !== undefined && part !== "").join("\n")
}

/** A refused write as an editor reads it. */
export function explainRefusal(
  error: RefusalInput,
  fields: readonly FieldConfig[],
  values: Record<string, unknown>,
): Explained {
  const explainer = explainerFor(error)
  if (explainer === undefined && (error.field !== undefined || isOwnWords(error))) {
    // A hook's or a field validator's refusal: already in the project's own words, about the field
    // it names, when it names one.
    const field = error.field ?? null
    return { field, message: field === null ? null : error.message, banner: error.message, details: null }
  }
  const found = explainer?.({ error, fields, values }) ?? {}
  const details = rawText(error)
  if (found.field !== undefined && found.message !== undefined) {
    return { field: found.field.name, message: found.message, banner: `${found.field.label} ${found.message}`, details }
  }
  return { field: null, message: null, banner: found.banner ?? FALLBACK, details }
}

/** The message under the input a refusal names, keyed by its field; none when it names no field. */
export function fieldErrorOf(explained: Explained | null): Record<string, string> {
  if (explained === null || explained.field === null || explained.message === null) return {}
  return { [explained.field]: explained.message }
}
