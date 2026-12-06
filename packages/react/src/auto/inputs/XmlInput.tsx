import React from "react"
import { type FieldInputProps } from "./contract.js"
import { CodeEditorSlot } from "./editors/CodeEditorSlot.js"
import { editorFieldProps } from "./editors/types.js"
import { Root } from "./field-parts.js"
import { stringOf } from "./lib/text.js"

/** XML or HTML text, edited with a highlighting editor when one is installed. */
export function XmlInput(props: FieldInputProps): React.ReactElement {
  const { value, onChange, className } = props
  const text = stringOf(value)
  return (
    <Root className={className}>
      <CodeEditorSlot
        {...editorFieldProps(props)}
        value={text}
        language="xml"
        onChange={onChange}
      />
    </Root>
  )
}
