import React from "react"
import { type FieldInputProps, inputId, invalidProps } from "./contract.js"
import { useInputParts } from "./parts.js"
import { cn } from "./style.js"
import { Rooted } from "./field-parts.js"

/** A money amount: the number box between a display-only `$` and a note saying it is one. */
function MoneyFrame({ children, className, hintClassName }: { children: React.ReactNode; className: string | undefined; hintClassName: string | undefined }): React.ReactElement {
  const { Text } = useInputParts()
  return (
    <div className={cn("flex items-center gap-1.5", className)}>
      <Text tone="muted" className="text-base" aria-hidden>$</Text>
      {children}
      <Text tone="muted" className={cn("text-[0.7rem]", hintClassName)}>Stored as decimal; currency symbol is display-only</Text>
    </div>
  )
}

export function NumberInput(props: FieldInputProps): React.ReactElement {
  const { config, value, onChange, readOnly, className, classNames } = props
  const { Input } = useInputParts()
  const isCurrency = config.options?.currency === true
  const input = (
    <Input
      id={inputId(config)}
      type="number"
      value={value === null || value === undefined ? "" : String(value)}
      onChange={(e) => { onChange(e.target.value === "" ? null : Number(e.target.value)) }}
      readOnly={readOnly}
      required={config.required}
      min={config.validation?.min}
      max={config.validation?.max}
      step={config.options?.step ?? (isCurrency ? "0.01" : undefined)}
      className={classNames?.control}
      {...invalidProps(props)}
    />
  )
  if (isCurrency) return <MoneyFrame className={className} hintClassName={classNames?.hint}>{input}</MoneyFrame>
  return <Rooted className={className}>{input}</Rooted>
}
