import React, { useState, useCallback } from "react"
import { type FieldInputProps, errorId } from "./contract.js"
import { CodeEditorSlot } from "./editors/CodeEditorSlot.js"
import { editorFieldProps } from "./editors/types.js"
import { FieldError } from "../field-error.js"
import { Root } from "../root.js"
import { messageOf } from "../lib/text.js"
import { cn } from "../parts.js"

/** Typed JSON read: its value (null for nothing typed), or why it is not JSON. */
function readJson(text: string): { value: unknown } | { error: string } {
  if (text.trim() === "") return { value: null }
  try {
    const value: unknown = JSON.parse(text)
    return { value }
  } catch (e) {
    return { error: messageOf(e, "Invalid JSON") }
  }
}

/** Reads the text when the editor leaves it: the form gets the JSON, or the reason it is not JSON is kept. */
function useJsonBlur(onChange: (value: unknown) => void): { parseError: string | null; handleBlur: (text: string) => void } {
  const [parseError, setParseError] = useState<string | null>(null)
  const handleBlur = useCallback((text: string) => {
    const read = readJson(text)
    if ("error" in read) {
      setParseError(read.error)
      return
    }
    setParseError(null)
    onChange(read.value)
  }, [onChange])
  return { parseError, handleBlur }
}

/** JSON edited as text, read when the editor leaves it; text that is not JSON is refused, not saved. */
export function JsonInput(props: FieldInputProps): React.ReactElement {
  const { config, value, onChange, className, classNames } = props
  const { parseError, handleBlur } = useJsonBlur(onChange)
  const field = editorFieldProps(props)
  const initialText = value !== null && value !== undefined ? JSON.stringify(value, null, 2) : ""

  return (
    <Root className={className} base="flex flex-col">
      <CodeEditorSlot
        {...field}
        value={initialText}
        language="json"
        onBlur={handleBlur}
        invalid={parseError !== null || props.error !== undefined}
        describedBy={parseError !== null ? errorId(config) : field.describedBy}
      />
      {parseError && <FieldError id={errorId(config)} className={classNames?.error}>{parseError}</FieldError>}
    </Root>
  )
}
