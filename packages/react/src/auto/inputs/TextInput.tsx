import React from "react"
import { type FieldInputProps, inputId, invalidProps } from "./contract.js"
import { useInputParts } from "./parts.js"
import { CharCount, Root } from "./field-parts.js"

export interface TextInputProps extends FieldInputProps {
  /** A long text field: the same input, drawn as a box of several lines. */
  multiline?: boolean | undefined
}

function inputType(widget: string): "email" | "url" | "text" {
  return widget === "email" ? "email" : widget === "url" ? "url" : "text"
}

/** Text, email, url, uuid and long text. Empty text is no value: the form gets null. */
export function TextInput(props: TextInputProps): React.ReactElement {
  const { config, value, onChange, readOnly, multiline, localePlaceholder, className, classNames } = props
  const { Input, Textarea } = useInputParts()
  const text = value === null || value === undefined ? "" : String(value)
  const maxLength = config.validation?.maxLength
  const shared = {
    id: inputId(config),
    value: text,
    readOnly,
    required: config.required,
    maxLength,
    minLength: config.validation?.minLength,
    placeholder: localePlaceholder,
    ...invalidProps(props),
    onChange: (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => { onChange(e.target.value || null) },
  }

  return (
    <Root className={className}>
      {multiline
        ? <Textarea face="prose" rows={6} className={classNames?.control} {...shared} />
        : <Input type={inputType(config.widget)} className={classNames?.control} {...shared} />}
      {maxLength !== undefined && <CharCount length={text.length} max={maxLength} className={classNames?.hint} />}
    </Root>
  )
}
