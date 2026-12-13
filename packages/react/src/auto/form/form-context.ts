import React from "react"
import type { ModelDetails } from "@supatype/common/model-details"
import type { FieldClassNames } from "../inputs/FieldInput.js"
import type { FormMode } from "./record-shape.js"
import type { RecordForm } from "./use-record-form.js"

/**
 * Class names for the parts of a form, documented once here. `className` on the form reaches its
 * outermost element; these reach what is inside. Each part of an input has its own slots, given
 * under `fieldParts`. A class given to a single `AutoInput` or `AutoSubmit` is added to the form's
 * class for the same slot, not put in its place.
 */
export interface AutoFormClassNames {
  /** The title above the fields. */
  title?: string | undefined
  /** The message that says why the save was refused, above the fields. */
  message?: string | undefined
  /** The text shown while the record loads, or when it is not found. */
  status?: string | undefined
  /** The box around all the fields. */
  fields?: string | undefined
  /** Each field's outermost element, with its label, input and error. */
  field?: string | undefined
  /** The label, error and input slots of each field. */
  fieldParts?: FieldClassNames | undefined
  /** The box around the submit button. */
  actions?: string | undefined
  /** The submit button. */
  submit?: string | undefined
}

/** What `AutoInput` and `AutoSubmit` read of the form that does not change as the person types. */
export interface FormControl {
  model: ModelDetails
  mode: FormMode
  recordKey: string
  setValue: RecordForm["setValue"]
  setVersion: RecordForm["setVersion"]
  classNames: AutoFormClassNames
  submitLabel: string
}

/** What changes as the person types: the values, what was refused, and whether a save is under way. */
export interface FormState {
  values: RecordForm["values"]
  errors: RecordForm["errors"]
  withheld: RecordForm["withheld"]
  version: RecordForm["version"]
  saving: boolean
}

export const FormControlContext = React.createContext<FormControl | null>(null)
export const FormStateContext = React.createContext<FormState | null>(null)

/** The form around the caller, or an error saying where the caller has to be. */
export function useFormControl(who: string): FormControl {
  const control = React.useContext(FormControlContext)
  if (control === null) throw new Error(`${who} has to be drawn inside an <AutoForm>.`)
  return control
}

export function useFormState(who: string): FormState {
  const state = React.useContext(FormStateContext)
  if (state === null) throw new Error(`${who} has to be drawn inside an <AutoForm>.`)
  return state
}
