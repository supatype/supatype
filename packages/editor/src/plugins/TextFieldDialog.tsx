import React from "react"
import { useEditorParts } from "../parts.js"

export interface TextFieldDialogProps {
  /** The dialog's accessible name. */
  label: string
  /** The text box's id and accessible name. */
  inputId: string
  inputLabel: string
  placeholder?: string | undefined
  value: string
  onChange: (value: string) => void
  onSave: () => void
  onClose: () => void
  /** False keeps Save disabled, as for alt text left empty. */
  canSave?: boolean | undefined
  /** The primary button's words. Defaults to Save. */
  saveLabel?: string | undefined
  /** A line of help shown above the text box. */
  notice?: string | undefined
}

/** A dialog with one text box, Cancel and Save: a code block's language, an image's alt text, an embed's link. */
export function TextFieldDialog(props: TextFieldDialogProps): React.ReactElement {
  const { Dialog, TextInput, ActionButton, Notice } = useEditorParts()
  const { label, inputId, inputLabel, placeholder, value, onChange, onSave, onClose, canSave = true, saveLabel = "Save", notice } = props
  return (
    <Dialog label={label} onClose={onClose}>
      {notice !== undefined && <Notice>{notice}</Notice>}
      <TextInput
        id={inputId}
        aria-label={inputLabel}
        placeholder={placeholder}
        value={value}
        onChange={(event) => { onChange(event.target.value) }}
        autoFocus
      />
      <ActionButton variant="secondary" onClick={onClose}>Cancel</ActionButton>
      <ActionButton variant="primary" disabled={!canSave} onClick={onSave}>{saveLabel}</ActionButton>
    </Dialog>
  )
}
