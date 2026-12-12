import { isVersionConflict, NestedWriteError, SupatypeError, type NestedResponse, type VersionOptions } from "@supatype/client"
import { reportThrown, type MutationOutcome, type MutationRequest } from "@supatype/client/bindings"
import type { ModelDetails } from "@supatype/common/model-details"
import { describeViolations, validateRecord, violationFieldErrors } from "@supatype/common/record-checks"
import { refusalOf, ruleWordsOf } from "./refusal.js"
import { rowOfEntry, type ChildCheck, type ChildErrors, type RelationChanges } from "./child-rows.js"
import { columnsToRead, rowToWrite, type FormMode, type FormValues } from "./record-shape.js"

/** A save that did not happen: why, in the words the form shows, and under which fields. */
export interface SaveFailure {
  message: string
  fieldErrors: Record<string, string>
  /** The server's refusal, or null when a check, the form's or the app's, stopped the save before anything was sent. */
  error: SupatypeError | null
  /** What is wrong with child rows, by relation and row, for a form that edits them. */
  childErrors?: ChildErrors | undefined
}

/**
 * A save that went through. `changed` is false when an existing record had nothing changed, so
 * nothing was sent, and true when the record was written. The stored record is read back only when
 * the form is given `returnRecord`: a person may be allowed to write a record they may not read,
 * and asking for it would refuse the write itself.
 */
export interface SaveSuccess {
  mode: FormMode
  /** The same as `changed`. */
  sent: boolean
  /** True when the record was written, false when there was nothing to write. */
  changed: boolean
  /** The row that was written, by column: only the changed columns for an existing record. */
  values: Record<string, unknown>
  /** The row as the server stored it, by column, when `returnRecord` asked for it and something was written; else null. */
  record: FormValues | null
  /** The child rows the save wrote, by relation, as the route answered. Left out when no child row was written. */
  children?: Readonly<Record<string, { created: readonly FormValues[]; updated: readonly FormValues[]; deleted: readonly FormValues[] }>> | undefined
}

export type SaveResult = ({ ok: true } & SaveSuccess) | { ok: false; failure: SaveFailure }

/** What the app's own check says is wrong: a message by field name. A field with none, or a blank one, is fine. */
export type FieldMessages = Readonly<Record<string, string | null | undefined>>

/** The app's own check of the values on the form, run on save after the built-in checks pass. May be async. */
export type ValidateRecord = (values: FormValues) => FieldMessages | undefined | Promise<FieldMessages | undefined>

/** The write of one table's rows, as `useMutation` gives it. */
export type WriteRows = (data: Record<string, unknown>, options: MutationRequest) => Promise<MutationOutcome<FormValues>>

/** A nested write as the form makes it: the parent, its child lists, and how it is versioned. */
export interface NestedCall {
  mode: FormMode
  /** Which row an update changes. */
  key: Record<string, unknown> | undefined
  record: Record<string, unknown>
  children: Record<string, RelationChanges>
  version: VersionOptions | undefined
}

/** The write of a parent and its child rows in one request, as `supatype.nested` gives it. */
export type WriteNested = (call: NestedCall) => Promise<NestedResponse<FormValues>>

/** What a save works from. */
export interface SaveInput {
  model: ModelDetails
  mode: FormMode
  /** Every value on the form. */
  values: FormValues
  /** What a write carries, by field name: the changed fields of an existing record, or the new record. */
  toWrite: FormValues
  /** Which row an update changes. */
  filter: Record<string, unknown> | undefined
  insert: WriteRows
  update: WriteRows
  /** The app's own check, run once the built-in ones pass. */
  validate?: ValidateRecord | undefined
  /** Ask the server for the written row, and give it back as `record`. */
  returnRecord?: boolean | undefined
  /** The form's child rows, checked as the save started. Left out for a form that edits none. */
  children?: ChildCheck | undefined
  nested?: WriteNested | undefined
  /** How a versioned model is to bump, what changed and which version was read. */
  version?: VersionOptions | undefined
}

/** The form's own checks, or null when the record passes them. */
function problemsWith(model: ModelDetails, values: FormValues): SaveFailure | null {
  const violations = validateRecord(model.fields, values)
  if (violations.length === 0) return null
  return { message: describeViolations(violations), fieldErrors: violationFieldErrors(model.fields, violations), error: null }
}

/** The messages that say something, by field name. */
function spoken(said: FieldMessages | undefined): Record<string, string> {
  const messages: Record<string, string> = {}
  for (const [name, text] of Object.entries(said ?? {})) {
    if (typeof text === "string" && text.trim() !== "") messages[name] = text
  }
  return messages
}

/** The app's own check, or null when it says nothing is wrong. A check that throws stops the save and says so. */
async function appChecks(validate: ValidateRecord | undefined, values: FormValues): Promise<SaveFailure | null> {
  if (validate === undefined) return null
  try {
    const fieldErrors = spoken(await validate(values))
    return Object.keys(fieldErrors).length === 0 ? null : { message: Object.values(fieldErrors).join("; "), fieldErrors, error: null }
  } catch (thrown) {
    return { message: reportThrown("useRecordForm validate", thrown).message, fieldErrors: {}, error: null }
  }
}

/** A save that could not start, said on the form as a whole. */
export function notSaved(message: string): SaveResult {
  return { ok: false, failure: { message, fieldErrors: {}, error: null } }
}

function refused(model: ModelDetails, error: SupatypeError): SaveResult {
  return { ok: false, failure: { ...refusalOf(error, model), error } }
}

/** What a plain write asks for beyond the row: the columns to read back, and how the record is versioned. */
function requestOptions(input: SaveInput): { select?: string; version?: VersionOptions } {
  return {
    ...(input.returnRecord === true && { select: columnsToRead(input.model) }),
    ...(input.version !== undefined && Object.keys(input.version).length > 0 && { version: input.version }),
  }
}

async function writeOnce(input: SaveInput, row: Record<string, unknown>): Promise<SaveResult> {
  const { model, mode, filter } = input
  const select = requestOptions(input)
  const outcome = mode === "create" ? await input.insert(row, select) : await input.update(row, { ...(filter !== undefined && { filter }), ...select })
  if (outcome.error !== null) return refused(model, outcome.error)
  return { ok: true, mode, sent: true, changed: true, values: row, record: outcome.data?.[0] ?? null }
}

/** The failure to show for a nested write the route refused: on the row it names when it names one, and on the form either way. */
function refusedNested(model: ModelDetails, error: SupatypeError, children: Extract<ChildCheck, { ok: true }>): SaveResult {
  if (isVersionConflict(error)) {
    const message = "This record changed since you opened it. Reload it and make your change again."
    return { ok: false, failure: { message, fieldErrors: {}, error } }
  }
  const entry = error instanceof NestedWriteError ? error.row : null
  const id = entry === null ? undefined : rowOfEntry(children.origins, entry)
  if (entry === null || id === undefined) return refused(model, error)
  const said = ruleWordsOf(error) ?? error.message
  const fields = error.field === undefined ? {} : { [error.field]: said }
  return { ok: false, failure: { message: error.message, fieldErrors: {}, error, childErrors: { [entry.relation]: { [id]: { message: error.message, fields } } } } }
}

async function writeNested(input: SaveInput, nested: WriteNested, children: Extract<ChildCheck, { ok: true }>): Promise<SaveResult> {
  const { model, mode, filter } = input
  const outcome = await nested({ mode, key: filter, record: rowToWrite(model, input.toWrite), children: children.children, version: input.version })
  if (outcome.error !== null || outcome.data === null) return refusedNested(model, outcome.error ?? new SupatypeError({ message: "The nested write answered with nothing" }), children)
  const record = input.returnRecord === true ? outcome.data.record : null
  return { ok: true, mode, sent: true, changed: true, values: rowToWrite(model, input.toWrite), record, children: outcome.data.children }
}

/** The form's own failures, and the child rows', as the one failure the form shows. */
function failureOf(parent: SaveFailure | null, children: ChildCheck | undefined): SaveFailure | null {
  if (children === undefined || children.ok) return parent
  const message = parent === null ? children.message : `${parent.message}; ${children.message}`
  return { message, fieldErrors: parent?.fieldErrors ?? {}, error: null, childErrors: children.errors }
}

/** True when a child row was added, changed or removed, so the save has to go through the nested write. */
function writesChildren(children: ChildCheck | undefined): children is Extract<ChildCheck, { ok: true }> {
  return children?.ok === true && Object.keys(children.children).length > 0
}

/**
 * Check the record and write it, as the signed-in person, in one request. Never throws: whatever
 * goes wrong comes back as a failure the form can show. A record with child rows that changed is
 * written with them in one transaction, through the nested route; otherwise it is the plain write.
 */
export async function saveRecord(input: SaveInput): Promise<SaveResult> {
  const problems = problemsWith(input.model, input.values) ?? (await appChecks(input.validate, input.values))
  const failure = failureOf(problems, input.children)
  if (failure !== null) return { ok: false, failure }
  const { children, nested } = input
  const withChildren = writesChildren(children) && nested !== undefined ? { children, nested } : undefined
  if (input.mode === "edit" && Object.keys(input.toWrite).length === 0 && withChildren === undefined) {
    return { ok: true, mode: "edit", sent: false, changed: false, values: {}, record: null }
  }
  try {
    if (withChildren !== undefined) return await writeNested(input, withChildren.nested, withChildren.children)
    return await writeOnce(input, rowToWrite(input.model, input.toWrite))
  } catch (thrown) {
    return refused(input.model, reportThrown(`useRecordForm("${input.model.tableName}")`, thrown))
  }
}
