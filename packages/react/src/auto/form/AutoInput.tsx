"use client"

import React from "react"
import type { ModelFieldDetails } from "@supatype/common/model-details"
import { FieldInput, type FieldClassNames } from "../inputs/FieldInput.js"
import { useFormView } from "./form-context.js"
import { isLocked } from "./record-shape.js"
import type { RecordForm } from "./use-record-form.js"

export interface AutoInputProps {
  /** The field's name in the model. */
  name: string
  /** The field's outermost element. Replaces the form's `classNames.field` for this field. */
  className?: string | undefined
  /** Slots of this field, over the form's `classNames.fieldParts`. */
  classNames?: FieldClassNames | undefined
}

interface DrawnFieldProps extends Omit<AutoInputProps, "name"> {
  form: RecordForm
  field: ModelFieldDetails
}

/**
 * The one place the form decides how a field's input is drawn.
 *
 * Attach here, later: a value the server withheld from this person is drawn as a padlock in place
 * of its input (withheld values), and a localised field is drawn once for the locale being edited
 * (localised fields). A linked record would be drawn as a nested form here too (nested forms). None
 * of the three is part of this release, so every field is drawn as its input.
 */
function DrawnField({ form, field, className, classNames }: DrawnFieldProps): React.ReactElement {
  const error = form.errors[field.name]
  return (
    <FieldInput
      config={field}
      value={form.values[field.name]}
      onChange={(next) => { form.setValue(field.name, next) }}
      readOnly={isLocked(form.model, field, form.mode)}
      record={form.values}
      recordSyncKey={form.recordKey}
      slugFollowSource={form.mode === "create"}
      {...(error !== undefined && { error })}
      {...(className !== undefined && { className })}
      {...(classNames !== undefined && { classNames })}
    />
  )
}

/** One field of the record by name: its label, its input and the reason it was refused. Draw it inside an `AutoForm`. */
export function AutoInput({ name, className, classNames }: AutoInputProps): React.ReactElement {
  const { form, classNames: formNames } = useFormView("AutoInput")
  const field = form.model.fields.find((f) => f.name === name)
  if (field === undefined) throw new Error(`The model "${form.model.tableName}" has no field "${name}".`)
  const slots = { ...formNames.fieldParts, ...classNames }
  return <DrawnField form={form} field={field} className={className ?? formNames.field} classNames={slots} />
}
