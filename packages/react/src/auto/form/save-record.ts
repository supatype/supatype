import type { SupatypeError } from "@supatype/client"
import { reportThrown, type MutationOutcome, type MutationRequest } from "@supatype/client/bindings"
import type { ModelDetails } from "@supatype/common/model-details"
import { describeViolations, validateRecord, violationFieldErrors } from "@supatype/common/record-checks"
import { refusalOf } from "./refusal.js"
import { columnsToRead, rowToWrite, type FormMode, type FormValues } from "./record-shape.js"

/** A save that did not happen: why, in the words the form shows, and under which fields. */
export interface SaveFailure {
  message: string
  fieldErrors: Record<string, string>
  /** The server's refusal, or null when a check, the form's or the app's, stopped the save before anything was sent. */
  error: SupatypeError | null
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
}

export type SaveResult = ({ ok: true } & SaveSuccess) | { ok: false; failure: SaveFailure }

/** What the app's own check says is wrong: a message by field name. A field with none, or a blank one, is fine. */
export type FieldMessages = Readonly<Record<string, string | null | undefined>>

/** The app's own check of the values on the form, run on save after the built-in checks pass. May be async. */
export type ValidateRecord = (values: FormValues) => FieldMessages | undefined | Promise<FieldMessages | undefined>

/** The write of one table's rows, as `useMutation` gives it. */
export type WriteRows = (data: Record<string, unknown>, options: MutationRequest) => Promise<MutationOutcome<FormValues>>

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

async function writeOnce(input: SaveInput, row: Record<string, unknown>): Promise<SaveResult> {
  const { model, mode, filter } = input
  const select = input.returnRecord === true ? { select: columnsToRead(model) } : {}
  const outcome = mode === "create" ? await input.insert(row, select) : await input.update(row, { ...(filter !== undefined && { filter }), ...select })
  if (outcome.error !== null) return refused(model, outcome.error)
  return { ok: true, mode, sent: true, changed: true, values: row, record: outcome.data?.[0] ?? null }
}

/**
 * Check the record and write it, as the signed-in person, in one request. Never throws: whatever
 * goes wrong comes back as a failure the form can show.
 */
export async function saveRecord(input: SaveInput): Promise<SaveResult> {
  const problems = problemsWith(input.model, input.values) ?? (await appChecks(input.validate, input.values))
  if (problems !== null) return { ok: false, failure: problems }
  if (input.mode === "edit" && Object.keys(input.toWrite).length === 0) {
    return { ok: true, mode: "edit", sent: false, changed: false, values: {}, record: null }
  }
  try {
    return await writeOnce(input, rowToWrite(input.model, input.toWrite))
  } catch (thrown) {
    return refused(input.model, reportThrown(`useRecordForm("${input.model.tableName}")`, thrown))
  }
}
