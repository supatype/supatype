import React from "react"
import { type FieldInputProps, inputId, invalidProps } from "./contract.js"
import { useInputParts } from "./parts.js"
import { Rooted } from "./field-parts.js"
import { fromLocalInput, localZoneName, toLocalInput } from "./lib/local-datetime.js"

/** A date or a date and time. A date-time is shown and typed in the person's own zone, and saved with its offset. */
export function DateInput(props: FieldInputProps): React.ReactElement {
  const { config, value, onChange, readOnly, className, classNames } = props
  const { Input } = useInputParts()
  const isDatetime = config.widget === "datetime"

  const forInput = (raw: unknown): string => (isDatetime ? toLocalInput(raw) : String(raw ?? "").slice(0, 10))
  // A temporal `Between` bounds the picker itself, so an out-of-range date is harder to pick than
  // to have rejected. The database enforces the same bound either way.
  const bound = (raw: number | string | undefined): string | undefined => (typeof raw === "string" ? forInput(raw) : undefined)

  const input = (
    <Input
      id={inputId(config)}
      type={isDatetime ? "datetime-local" : "date"}
      min={bound(config.validation?.min)}
      max={bound(config.validation?.max)}
      value={forInput(value)}
      {...(isDatetime && { title: `Your local time (${localZoneName()})` })}
      onChange={(e) => {
        const v = e.target.value
        onChange(v === "" ? null : isDatetime ? fromLocalInput(v) : v)
      }}
      readOnly={readOnly}
      required={config.required}
      className={classNames?.control}
      {...invalidProps(props)}
    />
  )
  return <Rooted className={className}>{input}</Rooted>
}
