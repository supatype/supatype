import React from "react"
import type { FieldConfig } from "../config.js"
import { EditFormFieldList } from "./EditFormFieldList.js"
import { EditFormSidebar } from "./EditFormSidebar.js"

export interface EditFormLayoutProps {
  mainFields: FieldConfig[]
  metaFields: FieldConfig[]
  values: Record<string, unknown>
  onChange: (fieldName: string, value: unknown) => void
  keyColumns: readonly string[]
  currentLocale: string
  defaultLocale: string
  recordSyncKey: string
  slugFollowSource: boolean
  saving: boolean
  /** Saves the form; left out for a reader who may not change the record. */
  onSave?: () => void
  /** When the last save landed; the sidebar says "Saved" beside Save for a moment. */
  savedAt?: number | null
  isCreate?: boolean
  /** The caller types the key (see `keyIsEntered`), so a create form lets them. */
  keyEntered?: boolean
  onDuplicate?: () => void
  onDelete?: () => void
  /** The canvas, shown in place of the form: the record's page with a side panel. */
  canvas?: React.ReactNode
  /** The record's own fields for the sidebar's Record tab, when the main column does not hold them (the canvas). */
  recordFields?: React.ReactNode
  /** Opens the preview slide-over. Rendered in the sidebar, beside the record's other actions. */
  previewAction?: React.ReactNode
  /** Publishing controls, rendered at the top of the sidebar. */
  publishing?: React.ReactNode
  /** Per-field messages from the last refused save, keyed by column. */
  fieldErrors?: Record<string, string>
  /** The model keeps drafts: many-to-many fields say their links are saved at once. */
  draftLinks?: boolean
  className?: string
}

export function EditFormLayout({
  mainFields,
  metaFields,
  values,
  onChange,
  keyColumns,
  currentLocale,
  defaultLocale,
  recordSyncKey,
  slugFollowSource,
  saving,
  onSave,
  savedAt,
  isCreate,
  keyEntered,
  onDuplicate,
  onDelete,
  previewAction,
  recordFields,
  publishing,
  canvas,
  fieldErrors,
  draftLinks,
  className,
}: EditFormLayoutProps): React.ReactElement {
  const showSidebar = true

  return (
    <div className={["st-edit-layout", className].filter(Boolean).join(" ")}>
      <div className="st-edit-main">
        {canvas ?? (
          <form
            className="st-edit-form"
            onSubmit={(e) => {
              e.preventDefault()
              onSave?.()
            }}
          >
            <EditFormFieldList
              fields={mainFields}
              values={values}
              onChange={onChange}
              keyColumns={keyColumns}
              currentLocale={currentLocale}
              defaultLocale={defaultLocale}
              recordSyncKey={recordSyncKey}
              slugFollowSource={slugFollowSource}
              keyEditable={isCreate === true && keyEntered === true}
              {...(fieldErrors !== undefined && { fieldErrors })}
              {...(draftLinks !== undefined && { draftLinks })}
            />
          </form>
        )}
      </div>
      {showSidebar && (
        <EditFormSidebar
          publishing={publishing}
          previewAction={previewAction}
          recordFields={recordFields}
          metaFields={metaFields}
          values={values}
          onChange={onChange}
          keyColumns={keyColumns}
          currentLocale={currentLocale}
          defaultLocale={defaultLocale}
          recordSyncKey={recordSyncKey}
          saving={saving}
          {...(onSave !== undefined && { onSave })}
          {...(savedAt !== undefined && { savedAt })}
          {...(isCreate !== undefined && { isCreate })}
          {...(onDuplicate !== undefined && { onDuplicate })}
          {...(onDelete !== undefined && { onDelete })}
        />
      )}
    </div>
  )
}
