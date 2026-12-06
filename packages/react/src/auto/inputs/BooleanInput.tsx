import React from "react"
import { type FieldInputProps, inputId } from "./contract.js"
import { useAutoParts } from "../parts.js"
import { cn } from "../style.js"
import { Root } from "../root.js"

/** A yes or no, as a switch that acts at once, with the answer written beside it. */
export function BooleanInput({ config, value, onChange, readOnly, className, classNames }: FieldInputProps): React.ReactElement {
  const { Switch, Text } = useAutoParts()
  return (
    <Root className={className} base="inline-flex items-center gap-2">
      <Switch id={inputId(config)} label={config.label} checked={value === true} onChange={onChange} disabled={readOnly} className={classNames?.control} />
      <Text tone="muted" className={cn("text-xs", classNames?.hint)}>{value === true ? "Yes" : "No"}</Text>
    </Root>
  )
}
