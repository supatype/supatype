import { useMemo } from "react"
import type { FieldConfig, ModelConfig } from "../config.js"
import { keyIsEntered, readOnlyUnless, splitEditFields } from "../lib/edit-field-layout.js"
import { applyFieldAccess, applyStudioKeeps, lockedColumns, possiblyWithheldColumns, studioKeptColumns, withPossiblyWithheld } from "../lib/field-access-layout.js"
import { keyFields } from "../lib/record-key.js"
import { useContentWriteOffered } from "./useContentWriteOffered.js"
import { useMaskableColumns } from "./useMaskableColumns.js"
import { useRecordAccess } from "./useRecordAccess.js"
import { useStudioCapability } from "./useStudioCapability.js"
import { isOperationOffered, useStudioFieldAccess } from "./useStudioFieldAccess.js"

/** What this caller may read, write and delete on the record open. */
export interface RecordFields {
  mainFields: FieldConfig[]
  metaFields: FieldConfig[]
  /** Columns a save neither sends nor checks. */
  locked: string[]
  keyColumns: string[]
  keyEntered: boolean
  canWrite: boolean
  seesDrafts: boolean
  deletable: boolean
  /** Another record of the model may be added. */
  insertable: boolean
}

interface Subject {
  model: ModelConfig
  recordId: string | undefined
  values: Record<string, unknown>
}

export function useRecordFields({ model, recordId, values }: Subject): RecordFields {
  const isCreate = recordId === undefined
  const keyColumns = useMemo(() => keyFields(model), [model.primaryKey, model.primaryKeyColumns])
  const fieldAccess = useStudioFieldAccess()
  const capability = useStudioCapability()
  // A viewer reads records: every input read only, and nothing that writes is offered.
  const canWrite = useContentWriteOffered()
  // What this record lets the caller do where the table-level verdict is `row`: delete it, and read
  // or write each column whose field rule reads the row.
  const recordAccess = useRecordAccess(model, recordId, fieldAccess)
  // With no field access answer, the columns a response says may be masked: a null in one may be a
  // withheld value, so it is neither shown as an empty input nor saved.
  const maskable = useMaskableColumns(model.tableName, fieldAccess.unavailable === true && !isCreate)
  // The columns the database's Studio guard keeps are never sent from Studio, on create or update.
  const studioKept = useMemo(() => studioKeptColumns(model, capability.mode), [model, capability.mode])
  const accessLocked = isCreate
    ? []
    : [...lockedColumns(fieldAccess, model.tableName, recordAccess.fields), ...possiblyWithheldColumns(maskable, values)]

  const keyEntered = keyIsEntered(model)
  // Per-column access, applied to the field lists rather than inside the widgets: a column this
  // record withholds shows the padlock, one the caller cannot write on it becomes a disabled input,
  // and one no caller can supply is left out of a create form instead of rendered as an input
  // nobody can satisfy.
  const { mainFields, metaFields } = useMemo(() => {
    const accessible = (fields: FieldConfig[]): FieldConfig[] => {
      const accessed = applyFieldAccess(fields, fieldAccess, model.tableName, isCreate, recordAccess.fields)
      return readOnlyUnless(canWrite, withPossiblyWithheld(applyStudioKeeps(accessed, studioKept), maskable, values))
    }
    const split = splitEditFields(model.fields, { keyColumns, isCreate, keyEntered, timestamps: model.timestamps })
    return { mainFields: accessible(split.mainFields), metaFields: accessible(split.metaFields) }
  }, [model, keyColumns, isCreate, keyEntered, canWrite, fieldAccess, recordAccess.fields, studioKept, maskable, values])

  return {
    mainFields,
    metaFields,
    locked: [...accessLocked, ...studioKept],
    keyColumns,
    keyEntered,
    canWrite,
    seesDrafts: canWrite && capability.seesDrafts,
    insertable: canWrite && isOperationOffered(fieldAccess, model.tableName, "create"),
    // Two layers: the table-level verdict withdraws the control where it is settled, and the
    // per-record affordance answers where it is not.
    deletable: !isCreate && canWrite && isOperationOffered(fieldAccess, model.tableName, "delete") && recordAccess.deletable !== false,
  }
}
