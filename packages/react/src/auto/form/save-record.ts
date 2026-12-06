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

/**
 * A save that went through. `sent` is false when an existing record had nothing changed, so nothing
 * was sent. The stored record is not read back: a person may be allowed to write a record they may
 * not read, and asking for it would refuse the write itself.
 */
export interface SaveSuccess {
  mode: FormMode
  sent: boolean
  /** The row that was written, by column: only the changed columns for an existing record. */
  values: Record<string, unknown>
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

/** The form's own checks, or null when the record passes them. */
function problemsWith(model: ModelDetails, values: FormValues): SaveFailure | null {
  const violations = validateRecord(model.fields, values)
  if (violations.length === 0) return null
  return { message: describeViolations(violations), fieldErrors: violationFieldErrors(model.fields, violations), error: null }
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
  const outcome = mode === "create" ? await input.insert(row, {}) : await input.update(row, filter === undefined ? {} : { filter })
  if (outcome.error !== null) return refused(model, outcome.error)
  return { ok: true, mode, sent: true, values: row }
}

/**
 * Check the record and write it, as the signed-in person, in one request. Never throws: whatever
 * goes wrong comes back as a failure the form can show.
 */
export async function saveRecord(input: SaveInput): Promise<SaveResult> {
  const problems = problemsWith(input.model, input.values)
  if (problems !== null) return { ok: false, failure: problems }
  if (input.mode === "edit" && Object.keys(input.toWrite).length === 0) {
    return { ok: true, mode: "edit", sent: false, values: {} }
  }
  try {
    return await writeOnce(input, rowToWrite(input.model, input.toWrite))
  } catch (thrown) {
    return refused(input.model, reportThrown(`useRecordForm("${input.model.tableName}")`, thrown))
  }
}
