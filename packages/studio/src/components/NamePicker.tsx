import React from "react"
import { Select } from "./ui.js"

export interface PickerOption {
  value: string
  label: string
}

/** Which declared one a page is showing. */
export function NamePicker({ label, options, value, onChange }: {
  label: string
  options: readonly PickerOption[]
  value: string
  onChange: (value: string) => void
}): React.ReactElement {
  return (
    <Select aria-label={label} value={value} onChange={(e) => onChange(e.target.value)}>
      {options.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
    </Select>
  )
}
