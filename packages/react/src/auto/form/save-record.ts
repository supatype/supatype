import type { SupatypeError } from "@supatype/client"
import { reportThrown, type MutationOutcome, type MutationRequest } from "@supatype/client/bindings"
import type { ModelDetails } from "@supatype/common/model-details"
import { describeViolations, validateRecord, violationFieldErrors } from "@supatype/common/record-checks"
import { refusalOf } from "./refusal.js"
import { rowToWrite, type FormMode, type FormValues } from "./record-shape.js"

/** A save that did not happen: why, in the words the form shows, and under which fields. */
export interface SaveFailure {
  message: string
  fieldErrors: Record<string, string>
  /** The server's refusal, or null when the form's own checks stopped the save before anything was sent. */
  error: SupatypeError | null
}

/** A save that went through. `sent` is false when an existing record had nothing changed, so nothing was sent. */
export interface SaveSuccess {
  mode: FormMode
  sent: boolean
  /** The row that was written, by column: only the changed columns for an existing record. */
  values: Record<string, unknown>
  /** The record as the server stored it, or null when this person may write it but not read it back. */
  record: FormValues | null
}

export type SaveResult = ({ ok: true } & SaveSuccess) | { ok: false; failure: SaveFailure }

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
}

const NOTHING_CHANGED = "No record was changed. It may have been removed, or your access does not let you change it."

/** True for a refusal of access: asking for the row back needs the right to read it. */
function isAccessRefusal(error: SupatypeError): boolean {
  return error.code === "42501" || error.status === 401 || error.status === 403
}

/**
 * A write that asks for the stored row back, and when that is refused for access alone, writes again
 * without asking. A person may be allowed to create a record they are not allowed to read, as with a
 * contact form. A write the server refused changes nothing, so the second attempt cannot double it.
 */
async function writeAndRead(write: WriteRows, row: Record<string, unknown>, options: MutationRequest): Promise<MutationOutcome<FormValues>> {
  const first = await write(row, { ...options, select: true })
  if (first.error === null || !isAccessRefusal(first.error)) return first
  return write(row, options)
}

/** The form's own checks, or null when the record passes them. */
export function problemsWith(model: ModelDetails, values: FormValues): SaveFailure | null {
  const violations = validateRecord(model.fields, values)
  if (violations.length === 0) return null
  return { message: describeViolations(violations), fieldErrors: violationFieldErrors(model.fields, violations), error: null }
}

function refused(model: ModelDetails, error: SupatypeError): SaveResult {
  return { ok: false, failure: { ...refusalOf(error, model.fields), error } }
}

async function writeOnce(input: SaveInput, row: Record<string, unknown>): Promise<SaveResult> {
  const { model, mode, filter } = input
  const outcome = mode === "create"
    ? await writeAndRead(input.insert, row, {})
    : await writeAndRead(input.update, row, filter === undefined ? {} : { filter })
  if (outcome.error !== null) return refused(model, outcome.error)
  if (mode === "edit" && outcome.data !== null && outcome.data.length === 0) {
    return { ok: false, failure: { message: NOTHING_CHANGED, fieldErrors: {}, error: null } }
  }
  return { ok: true, mode, sent: true, values: row, record: outcome.data?.[0] ?? null }
}

/**
 * Check the record and write it, as the signed-in person. Never throws: whatever goes wrong comes
 * back as a failure the form can show.
 */
export async function saveRecord(input: SaveInput): Promise<SaveResult> {
  const problems = problemsWith(input.model, input.values)
  if (problems !== null) return { ok: false, failure: problems }
  if (input.mode === "edit" && Object.keys(input.toWrite).length === 0) {
    return { ok: true, mode: "edit", sent: false, values: {}, record: null }
  }
  try {
    return await writeOnce(input, rowToWrite(input.model, input.toWrite))
  } catch (thrown) {
    return refused(input.model, reportThrown(`useRecordForm("${input.model.tableName}")`, thrown))
  }
}
