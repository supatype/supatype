import React from "react"
import { type FieldInputProps, inputId } from "./contract.js"
import { useInputParts } from "./parts.js"
import { cn, tk } from "./style.js"

/** A yes or no, as a switch that acts at once, with the answer written beside it. */
export function BooleanInput({ config, value, onChange, readOnly, className, classNames }: FieldInputProps): React.ReactElement {
  const { Switch } = useInputParts()
  return (
    <span className={cn("inline-flex items-center gap-2", className)}>
      <Switch id={inputId(config)} label={config.label} checked={value === true} onChange={onChange} disabled={readOnly} className={classNames?.control} />
      <span className={cn("text-xs", tk.textMutedForeground, classNames?.hint)}>{value === true ? "Yes" : "No"}</span>
    </span>
  )
}
