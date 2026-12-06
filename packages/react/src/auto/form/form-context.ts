import React from "react"
import type { FieldClassNames } from "../inputs/FieldInput.js"
import type { RecordForm } from "./use-record-form.js"

/**
 * Class names for the parts of a form, documented once here. `className` on the form reaches its
 * outermost element; these reach what is inside. Each part of an input has its own slots, given
 * under `field`.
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

/** What `AutoInput` and `AutoSubmit` read from the `AutoForm` around them. */
export interface FormView {
  form: RecordForm
  classNames: AutoFormClassNames
  submitLabel: string
}

export const FormContext = React.createContext<FormView | null>(null)

/** The form around the caller, or an error saying where the caller has to be. */
export function useFormView(who: string): FormView {
  const view = React.useContext(FormContext)
  if (view === null) throw new Error(`${who} has to be drawn inside an <AutoForm>.`)
  return view
}
