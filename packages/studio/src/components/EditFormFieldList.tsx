import React from "react"
import type { FieldConfig } from "../config.js"
import { getLocalizedFieldValue, getLocalizedFieldPlaceholder } from "../lib/edit-field-layout.js"
import { setLocalizedFieldValue } from "../lib/localized-field.js"
import { FieldWidget } from "../widgets/FieldWidget.js"

export interface EditFormFieldListProps {
  fields: FieldConfig[]
  values: Record<string, unknown>
  onChange: (fieldName: string, value: unknown) => void
  keyColumns: readonly string[]
  currentLocale: string
  defaultLocale: string
  recordSyncKey: string
  slugFollowSource: boolean
  variant?: "default" | "meta" | "document"
  /** The key can be typed here: a new record whose key the database does not fill. */
  keyEditable?: boolean
  /** Per-field messages from the last refused save, keyed by column. */
  fieldErrors?: Record<string, string>
  /** The model keeps drafts: many-to-many fields say their links are saved at once. */
  draftLinks?: boolean
  /** Per field, how often its value was replaced from outside: an editor that reads only as it mounts is mounted again. */
  revisions?: Record<string, number>
}

export function EditFormFieldList({
  fields,
  values,
  onChange,
  keyColumns,
  currentLocale,
  defaultLocale,
  recordSyncKey,
  slugFollowSource,
  variant = "default",
  keyEditable = false,
  fieldErrors,
  draftLinks = false,
  revisions,
}: EditFormFieldListProps): React.ReactElement {
  return (
    <>
      {fields.map((fieldConfig) => (
        <FieldWidget
          key={`${fieldConfig.name}-${currentLocale}-${variant}-${revisions?.[fieldConfig.name] ?? 0}`}
          config={fieldConfig}
          {...(fieldErrors?.[fieldConfig.name] !== undefined && {
            error: fieldErrors[fieldConfig.name],
          })}
          value={getLocalizedFieldValue(values, fieldConfig, currentLocale, defaultLocale)}
          localePlaceholder={getLocalizedFieldPlaceholder(
            values,
            fieldConfig,
            currentLocale,
            defaultLocale,
          )}
          onChange={(val) => {
            onChange(
              fieldConfig.name,
              setLocalizedFieldValue(values[fieldConfig.name], fieldConfig.localized, currentLocale, val),
            )
          }}
          readOnly={
            variant === "meta" ||
            fieldConfig.readOnly === true ||
            (!keyEditable && keyColumns.includes(fieldConfig.name))
          }
          record={values}
          currentLocale={currentLocale}
          defaultLocale={defaultLocale}
          recordSyncKey={recordSyncKey}
          slugFollowSource={slugFollowSource}
          variant={variant}
          draftLinks={draftLinks}
        />
      ))}
    </>
  )
}
