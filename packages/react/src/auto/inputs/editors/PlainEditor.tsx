import React, { useEffect, useState } from "react"
import { useAutoParts } from "../../parts.js"
import type { CodeEditorProps } from "./types.js"

/**
 * The box a code, JSON or XML input shows while its editor loads and when it cannot be loaded.
 * It keeps what is typed as its own text, as the editor does, and takes the value again when it
 * changes from outside, so a JSON field that is refused for not parsing keeps the text typed.
 */
export function PlainEditor({ id, label, value, readOnly, onChange, onBlur, className, invalid, describedBy }: CodeEditorProps): React.ReactElement {
  const { Textarea } = useAutoParts()
  const [text, setText] = useState(value)
  useEffect(() => { setText(value) }, [value])
  return (
    <Textarea
      id={id}
      aria-label={label}
      label={label}
      labelHidden
      face="code"
      rows={8}
      spellCheck={false}
      value={text}
      readOnly={readOnly}
      className={className}
      {...(invalid === true && { "aria-invalid": true })}
      {...(describedBy !== undefined && { "aria-describedby": describedBy })}
      onChange={(e) => { setText(e.target.value); onChange?.(e.target.value) }}
      onBlur={(e) => { onBlur?.(e.target.value) }}
    />
  )
}
