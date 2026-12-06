import React from "react"
import { type FieldInputProps, inputId, invalidProps } from "./contract.js"
import { useAutoParts } from "../parts.js"
import { cn } from "../style.js"
import { FieldHint } from "./field-parts.js"
import { Root } from "../root.js"
import { isJsonObject } from "../lib/json.js"
import { stringOf } from "../lib/text.js"

/**
 * Editor for a `Currency<Code>` field, `{ amount, code }` stored as JSONB, where `amount` is a
 * string of minor units (1050 is 10.50) and `code` is the ISO currency.
 *
 * The input edits minor units, because that is what the row holds and what arithmetic elsewhere will
 * use. Dividing by 100 to show a friendlier number would be wrong for the currencies that do not
 * have two decimal places: JPY has none, KWD has three. So the human-readable figure is a
 * read-only preview produced by `Intl.NumberFormat`, which knows each currency's exponent.
 */

/** Minor units as a formatted major-unit string, or null when it cannot be done faithfully. */
function formatMinorUnits(amount: string, code: string): string | null {
  if (amount.trim() === "" || code.trim() === "") return null
  if (!/^-?\d+$/.test(amount.trim())) return null
  try {
    const formatter = new Intl.NumberFormat(undefined, { style: "currency", currency: code })
    const exponent = formatter.resolvedOptions().maximumFractionDigits ?? 2
    return formatter.format(Number(amount) / 10 ** exponent)
  } catch {
    // An unknown currency code: say nothing rather than guess at two decimal places.
    return null
  }
}

export function CurrencyInput(props: FieldInputProps): React.ReactElement {
  const { config, value, onChange, readOnly, className, classNames } = props
  const { Input } = useAutoParts()
  const current = isJsonObject(value) ? value : {}
  const amount = stringOf(current["amount"])
  const code = stringOf(current["code"])
  const preview = formatMinorUnits(amount, code)

  return (
    <Root className={className} base="flex flex-col">
      <div className="flex gap-2">
        <div className="min-w-0 flex-1">
          <Input id={inputId(config)} className={classNames?.control} value={amount} inputMode="numeric" placeholder="minor units, e.g. 1050" readOnly={readOnly} onChange={(e) => onChange({ ...current, amount: e.target.value })} {...invalidProps(props)} />
        </div>
        <Input aria-label={`${config.label} currency code`} className={cn("w-24 uppercase", classNames?.control)} value={code} placeholder="GBP" maxLength={3} readOnly={readOnly} onChange={(e) => onChange({ ...current, code: e.target.value.toUpperCase() })} />
      </div>
      <FieldHint className={classNames?.hint}>{preview !== null ? `${preview}, stored as ${amount} minor units` : "Amount in minor units"}</FieldHint>
    </Root>
  )
}
