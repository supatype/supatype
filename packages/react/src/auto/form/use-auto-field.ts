import { useCallback } from "react"
import type { ModelFieldDetails } from "@supatype/common/model-details"
import { useChildRelation } from "./child-form-context.js"
import { useFormControl, useFormState } from "./form-context.js"
import { fieldNamed, isLocked } from "./record-shape.js"

/** One field of the form an `AutoForm` holds, for a control of your own. */
export interface AutoField {
  /** What the field holds now. */
  value: unknown
  /** Change what the field holds, as typing into it would. Stable. */
  setValue(value: unknown): void
  /** The sentence the form shows under the field, or undefined when there is none. */
  error: string | undefined
  /** The field's details, as the built-in inputs get them: label, widget, rules and options. */
  config: ModelFieldDetails
  /** True when a person may not change the field: the model marks it read only, it is the key, or its value is withheld. */
  readOnly: boolean
}

/** The field of the surrounding form, or an error saying `who` has to be drawn inside an `AutoForm`. The one path the built-in inputs and `useAutoField` read through. */
export function useFormField(name: string, who: string): AutoField {
  const { model, mode, setValue } = useFormControl(who)
  const { values, errors, withheld } = useFormState(who)
  const config = fieldNamed(model, name)
  // A relation the form writes with the record is not a column, so the lock on one does not apply to it.
  const writesChildren = useChildRelation(name) !== undefined
  const set = useCallback((next: unknown) => { setValue(name, next) }, [setValue, name])
  return { value: values[name], setValue: set, error: errors[name], config, readOnly: (!writesChildren && isLocked(model, config, mode)) || withheld[name] !== undefined }
}

/**
 * The value, setter, error and details of one field, for a control of your own drawn inside an
 * `AutoForm`. Throws when drawn outside one, or when the model has no field of that name.
 */
export function useAutoField(name: string): AutoField {
  return useFormField(name, "useAutoField")
}
