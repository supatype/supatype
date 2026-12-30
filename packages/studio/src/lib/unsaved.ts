import type { FieldConfig, ModelConfig } from "../config.js"
import { sameValue } from "./changedFields.js"
import { emptyRequiredFields } from "./incomplete-draft.js"
import { linkColumns } from "./relation-link.js"
import { describeViolations, validateRecord } from "./validate-record.js"

/** A blank and a missing value are the same: nothing. */
function held(value: unknown): unknown {
  return value === "" || value === undefined ? null : value
}

/** The columns of `values` that differ from `baseline`, less those in `skip`, which are never sent. */
export function unsavedColumns(
  baseline: Record<string, unknown> | null,
  values: Record<string, unknown>,
  skip: readonly string[],
): string[] {
  return Object.keys(values).filter((column) => !skip.includes(column) && !sameValue(held(baseline?.[column]), held(values[column])))
}

/** `record`'s entries under `columns`; a column it does not hold reads as null. */
export function pickColumns(record: Record<string, unknown> | null, columns: readonly string[]): Record<string, unknown> {
  return Object.fromEntries(columns.map((column) => [column, record?.[column] ?? null]))
}

/** The fields `columns` belong to: a relation's link columns count as the relation. */
export function fieldsAt(fields: readonly FieldConfig[], columns: readonly string[]): FieldConfig[] {
  return fields.filter((f) => [f.name, ...linkColumns(f)].some((column) => columns.includes(column)))
}

/** Every column the form's fields are stored in. */
export function storedColumns(fields: readonly FieldConfig[]): string[] {
  return fields.flatMap((f) => {
    const columns = linkColumns(f)
    return columns.length > 0 ? columns : [f.name]
  })
}

/**
 * The columns among `columns` that hold something a person fills in. A page told of one it does not
 * mark reads itself again, so the database's own stamps and read-only columns are left out.
 */
export function personColumns(model: ModelConfig, columns: readonly string[]): string[] {
  const stamps = model.timestamps ? ["created_at", "updated_at"] : []
  const kept = [...stamps, ...(model.studioKeeps ?? [])]
  return columns.filter((column) => !kept.includes(column) && fieldsAt(model.fields, [column]).some((f) => f.readOnly !== true && f.hidden !== true))
}

export interface SaveCheck {
  model: ModelConfig
  values: Record<string, unknown>
  /** The columns waiting to be saved. */
  changed: readonly string[]
  /** Columns the save neither sends nor checks. */
  locked: readonly string[]
}

/**
 * Why what is typed cannot be saved yet, in words, or null when it can. A required field counts only
 * when the person changed it, so a record opened already incomplete still saves its other fields.
 */
export function whyNotSaveable({ model, values, changed, locked }: SaveCheck): string | null {
  const missing = fieldsAt(emptyRequiredFields(model, values), changed)
  if (missing.length > 0) return `${missing.map((f) => f.label).join(", ")} ${missing.length === 1 ? "is" : "are"} needed`
  const checked = model.fields.filter((f) => !locked.includes(f.name))
  const violations = validateRecord(checked, values, model.constraints ?? [])
  return violations.length === 0 ? null : describeViolations(violations)
}
