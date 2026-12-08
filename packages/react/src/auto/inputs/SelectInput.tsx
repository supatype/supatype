import React from "react"
import { type FieldInputProps, boxProps, inputId } from "./contract.js"
import { useAutoParts } from "../parts.js"
import { Root } from "../root.js"
import { optionLabel } from "../lib/option-label.js"

const NO_OPTIONS: readonly string[] = []

function isEmptySelectValue(value: unknown): boolean {
  return value === null || value === undefined || value === ""
}

/**
 * A choice from the values the schema lists, each shown in friendly words (`in_progress` reads "In
 * progress", or the words the app gave in `display.optionLabels`) and saved as the value itself.
 *
 * With nothing chosen it shows a blank "Select" option, whether the field is required or not, so
 * what the box shows is what is saved: a required select left alone saves nothing and is refused
 * as an empty required field is, instead of quietly saving its first value.
 */
export function SelectInput(props: FieldInputProps): React.ReactElement {
  const { config, value, onChange, readOnly, className, classNames, display } = props
  const { Select } = useAutoParts()
  const options = config.options?.values ?? NO_OPTIONS
  const selectValue = isEmptySelectValue(value) ? "" : String(value)
  // A saved value the schema no longer lists is still what is saved, so the box shows it.
  const unlisted = selectValue !== "" && !options.includes(selectValue)
  const choices = unlisted ? [...options, selectValue] : options

  return (
    <Root className={className}>
      <Select
        id={inputId(config)}
        className={classNames?.control}
        value={selectValue}
        onChange={(e) => { onChange(e.target.value || null) }}
        disabled={readOnly}
        required={config.required}
        {...boxProps(props)}
      >
        <option value="" disabled={config.required}>{config.required ? "Select" : "Select…"}</option>
        {choices.map((opt) => <option key={opt} value={opt}>{optionLabel(opt, display?.optionLabels)}</option>)}
      </Select>
    </Root>
  )
}
