import React from "react"
import { type FieldInputProps, inputId, invalidProps } from "./contract.js"
import { CodeEditorSlot } from "./editors/CodeEditorSlot.js"
import { Root } from "./field-parts.js"

/** XML or HTML text, edited with a highlighting editor when one is installed. */
export function XmlInput(props: FieldInputProps): React.ReactElement {
  const { config, value, onChange, readOnly, className, classNames } = props
  const text = typeof value === "string" ? value : ""
  return (
    <Root className={className}>
      <CodeEditorSlot
        id={inputId(config)}
        label={config.label}
        value={text}
        language="xml"
        readOnly={readOnly}
        onChange={onChange}
        className={classNames?.control}
        invalid={props.error !== undefined}
        describedBy={invalidProps(props)["aria-describedby"]}
      />
    </Root>
  )
}
