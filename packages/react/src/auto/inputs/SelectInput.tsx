import React, { useEffect } from "react"
import { type FieldInputProps, inputId, invalidProps } from "./contract.js"
import { useInputParts } from "./parts.js"
import { Rooted } from "./field-parts.js"

const NO_OPTIONS: readonly string[] = []

function isEmptySelectValue(value: unknown): boolean {
  return value === null || value === undefined || value === ""
}

/**
 * A required select omits a blank option, but React still starts with value="". Browsers show the
 * first <option> while form state stays empty until onChange, so a save could omit the column and
 * the database would refuse the NOT NULL. This hands the form the first value as the input opens.
 */
function useRequiredStart({ config, onChange, readOnly }: FieldInputProps, empty: boolean, firstOption: string | undefined): void {
  useEffect(() => {
    if (readOnly || !empty || !config.required || firstOption === undefined) return
    onChange(firstOption)
  }, [readOnly, empty, config.required, firstOption, onChange])
}

/** A choice from the values the schema lists. A required one starts on its first value. */
export function SelectInput(props: FieldInputProps): React.ReactElement {
  const { config, value, onChange, readOnly, className, classNames } = props
  const { Select } = useInputParts()
  const options = config.options?.values ?? NO_OPTIONS
  const empty = isEmptySelectValue(value)
  const firstOption = options[0]
  const selectValue = empty ? (config.required && firstOption !== undefined ? firstOption : "") : String(value)
  useRequiredStart(props, empty, firstOption)

  return (
    <Rooted className={className}>
      <Select
        id={inputId(config)}
        className={classNames?.control}
        value={selectValue}
        onChange={(e) => { onChange(e.target.value || null) }}
        disabled={readOnly}
        required={config.required}
        {...invalidProps(props)}
      >
        {!config.required && <option value="">Select…</option>}
        {options.map((opt) => <option key={opt} value={opt}>{opt}</option>)}
      </Select>
    </Rooted>
  )
}
