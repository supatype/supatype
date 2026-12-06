"use client"

import React from "react"
import type { ModelFieldDetails } from "@supatype/common/model-details"
import { FieldInput, type FieldClassNames } from "../inputs/FieldInput.js"
import { useFormControl, useFormState } from "./form-context.js"
import { joinClass, joinFieldNames } from "./merge-class-names.js"
import { fieldNamed, isLocked, usesRecord, type FormMode, type FormValues } from "./record-shape.js"

export interface AutoInputProps {
  /** The field's name in the model. */
  name: string
  /** Added to the form's `classNames.field`: the field's outermost element. */
  className?: string | undefined
  /** Added, slot by slot, to the form's `classNames.fieldParts`. */
  classNames?: FieldClassNames | undefined
}

interface DrawnFieldProps {
  field: ModelFieldDetails
  value: unknown
  error: string | undefined
  locked: boolean
  /** The whole record, for an input made from other fields. Left out for the rest, so typing elsewhere does not redraw them. */
  record: FormValues | undefined
  recordKey: string
  mode: FormMode
  onChange(value: unknown): void
  className: string | undefined
  classNames: FieldClassNames | undefined
}

/**
 * The one place the form decides how a field's input is drawn.
 *
 * Attach here, later: a value the server withheld from this person is drawn as a padlock in place
 * of its input (withheld values), and a localised field is drawn once for the locale being edited
 * (localised fields). A linked record would be drawn as a nested form here too (nested forms). None
 * of the three is part of this release, so every field is drawn as its input.
 *
 * Memoised: it is redrawn only when this field's own value, error or class names change.
 */
const DrawnField = React.memo(function DrawnField({ field, value, error, locked, record, recordKey, mode, onChange, className, classNames }: DrawnFieldProps): React.ReactElement {
  return (
    <FieldInput
      config={field}
      value={value}
      onChange={onChange}
      readOnly={locked}
      recordSyncKey={recordKey}
      slugFollowSource={mode === "create"}
      {...(record !== undefined && { record })}
      {...(error !== undefined && { error })}
      {...(className !== undefined && { className })}
      {...(classNames !== undefined && { classNames })}
    />
  )
})

/** One field of the record by name: its label, its input and the reason it was refused. Draw it inside an `AutoForm`. */
export function AutoInput({ name, className, classNames }: AutoInputProps): React.ReactElement {
  const { model, mode, recordKey, setValue, classNames: formNames } = useFormControl("AutoInput")
  const { values, errors } = useFormState("AutoInput")
  const field = fieldNamed(model, name)
  const onChange = React.useCallback((next: unknown) => { setValue(name, next) }, [setValue, name])
  const slots = React.useMemo(() => joinFieldNames(formNames.fieldParts, classNames), [formNames.fieldParts, classNames])
  return (
    <DrawnField
      field={field}
      value={values[name]}
      error={errors[name]}
      locked={isLocked(model, field, mode)}
      record={usesRecord(field) ? values : undefined}
      recordKey={recordKey}
      mode={mode}
      onChange={onChange}
      className={joinClass(formNames.field, className)}
      classNames={slots}
    />
  )
}
