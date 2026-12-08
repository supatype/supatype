import React from "react"
import { type FieldInputProps, inputId, invalidProps } from "./contract.js"
import { cn, useAutoParts } from "../parts.js"
import { Root } from "../root.js"
import { yesNo } from "../lib/yes-no.js"

/** A yes or no, as a switch that acts at once, with the answer written beside it. */
export function BooleanInput(props: FieldInputProps): React.ReactElement {
  const { config, value, onChange, readOnly, className, classNames } = props
  const { Switch, Text } = useAutoParts()
  const describedBy = invalidProps(props)["aria-describedby"]
  return (
    <Root className={className} base="inline-flex items-center gap-2">
      <Switch id={inputId(config)} label={config.label} checked={value === true} onChange={onChange} disabled={readOnly} className={classNames?.control} {...(describedBy !== undefined && { "aria-describedby": describedBy })} />
      <Text tone="muted" className={cn("text-xs", classNames?.hint)}>{yesNo(value === true)}</Text>
    </Root>
  )
}
