import type { FieldConfig } from "../config.js"
import type { EditFormFieldListProps } from "./EditFormFieldList.js"

/** The form's own fields, values and change handler, handed to Galley so every surface edits the same record. */
export type RecordForm = Omit<EditFormFieldListProps, "fields"> & { fields: FieldConfig[] }
