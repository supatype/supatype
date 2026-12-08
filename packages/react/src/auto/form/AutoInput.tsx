"use client"

import React from "react"
import type { ModelFieldDetails, ModelFieldWidget } from "@supatype/common/model-details"
import { FieldInput, type FieldClassNames } from "../inputs/FieldInput.js"
import type { FieldDisplay } from "../inputs/contract.js"
import { assertAffixes, withWidget } from "../lib/widget-override.js"
import { useFormControl, useFormState } from "./form-context.js"
import { joinClass, joinFieldNames } from "./merge-class-names.js"
import type { Withheld } from "../lib/withheld.js"
import { fieldNamed, isLocked, usesRecord, type FormMode, type FormValues } from "./record-shape.js"

export interface AutoInputProps {
  /** The field's name in the model. */
  name: string
  /** Replaces the label from the model details. */
  label?: string | undefined
  /** A line of help under the input. */
  help?: string | undefined
  /** Short text before the box. Throws for an input with no single box to draw it beside (a switch, a file, blocks). */
  prefix?: string | undefined
  /** Short text after the box, such as a unit: `suffix="hours"`. Throws as `prefix` does. */
  suffix?: string | undefined
  /**
   * Draws the field with another input kind, such as a text field as `"textarea"`. A kind that
   * cannot hold the field's value as it is (a text field as `"number"`, a long text field as
   * `"text"`, any field but a slug as `"slug"`) throws an error naming both, when the input is
   * drawn. Pass `"select"` only for a field that lists its values.
   */
  widget?: ModelFieldWidget | undefined
  /** The words shown for each saved choice of a select, by value: `{ in_progress: "Doing" }`. The saved value never changes. An inline object is safe; it only means the field redraws whenever the form does. An object defined once avoids that. */
  optionLabels?: Readonly<Record<string, string>> | undefined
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
  /** Set when the server withheld this field's value: a padlock is drawn in place of the input. */
  withheld: Withheld | undefined
  /** The whole record, for an input made from other fields. Left out for the rest, so typing elsewhere does not redraw them. */
  record: FormValues | undefined
  recordKey: string
  mode: FormMode
  onChange(value: unknown): void
  display: FieldDisplay | undefined
  className: string | undefined
  classNames: FieldClassNames | undefined
}

/**
 * The one place the form decides how a field's input is drawn.
 *
 * A value the server withheld from this person is drawn as a padlock in place of its input, and the
 * field is locked. Attach here, later: a localised field is drawn once for the locale being edited
 * (localised fields), and a linked record as a nested form (nested forms). Neither is part of this
 * release, so every other field is drawn as its input.
 *
 * Memoised: it is redrawn only when this field's own value, error or class names change.
 */
const DrawnField = React.memo(function DrawnField({ field, value, error, locked, withheld, record, recordKey, mode, onChange, display, className, classNames }: DrawnFieldProps): React.ReactElement {
  return (
    <FieldInput
      config={field}
      value={value}
      onChange={onChange}
      readOnly={locked}
      {...(display !== undefined && { display })}
      {...(withheld !== undefined && { withheld })}
      recordSyncKey={recordKey}
      slugFollowSource={mode === "create"}
      {...(record !== undefined && { record })}
      {...(error !== undefined && { error })}
      {...(className !== undefined && { className })}
      {...(classNames !== undefined && { classNames })}
    />
  )
})

/** The display extras that were given, or nothing when none was, so a plain field draws exactly as before. */
function displayOf({ label, help, prefix, suffix, optionLabels }: FieldDisplay): FieldDisplay | undefined {
  const display: FieldDisplay = {
    ...(label !== undefined && { label }),
    ...(help !== undefined && { help }),
    ...(prefix !== undefined && { prefix }),
    ...(suffix !== undefined && { suffix }),
    ...(optionLabels !== undefined && { optionLabels }),
  }
  return Object.keys(display).length === 0 ? undefined : display
}

/** One field of the record by name: its label, its input and the reason it was refused. Draw it inside an `AutoForm`. */
export function AutoInput({ name, label, help, prefix, suffix, widget, optionLabels, className, classNames }: AutoInputProps): React.ReactElement {
  const { model, mode, recordKey, setValue, classNames: formNames } = useFormControl("AutoInput")
  const { values, errors, withheld } = useFormState("AutoInput")
  const named = fieldNamed(model, name)
  const field = React.useMemo(() => {
    const drawn = withWidget(named, widget)
    assertAffixes(drawn, { prefix, suffix })
    return drawn
  }, [named, widget, prefix, suffix])
  const display = React.useMemo(() => displayOf({ label, help, prefix, suffix, optionLabels }), [label, help, prefix, suffix, optionLabels])
  const onChange = React.useCallback((next: unknown) => { setValue(name, next) }, [setValue, name])
  const slots = React.useMemo(() => joinFieldNames(formNames.fieldParts, classNames), [formNames.fieldParts, classNames])
  return (
    <DrawnField
      field={field}
      value={values[name]}
      error={errors[name]}
      locked={isLocked(model, field, mode)}
      withheld={withheld[name]}
      record={usesRecord(field) ? values : undefined}
      recordKey={recordKey}
      mode={mode}
      onChange={onChange}
      display={display}
      className={joinClass(formNames.field, className)}
      classNames={slots}
    />
  )
}
