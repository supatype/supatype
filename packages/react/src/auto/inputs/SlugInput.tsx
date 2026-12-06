import React from "react"
import { type FieldInputProps, inputId, invalidProps } from "./contract.js"
import { useInputParts } from "./parts.js"
import { slugifyInput } from "./lib/slugify.js"
import { readScalarFromRecord } from "./lib/read-record-scalar.js"
import { CharCount, RefillButton } from "./field-parts.js"
import { useDerivedField } from "./hooks/use-derived-field.js"

/** A slug, made from another field (the title by default) until the editor types their own. */
export function SlugInput(props: FieldInputProps): React.ReactElement {
  const { config, value, readOnly, record, currentLocale, defaultLocale, className, classNames } = props
  const { Input } = useInputParts()
  const fromField = config.options?.from ?? "title"
  const text = value === null || value === undefined ? "" : String(value)
  const maxLength = config.validation?.maxLength
  const slug = useDerivedField(slugifyInput(readScalarFromRecord(record, fromField, currentLocale, defaultLocale)), props)

  return (
    <div className={className}>
      <div className="flex w-full items-center gap-2">
        <div className="min-w-0 flex-1">
          <Input
            id={inputId(config)}
            type="text"
            className={classNames?.control}
            value={text}
            onChange={(e) => { slug.type(e.target.value) }}
            readOnly={readOnly}
            required={config.required}
            maxLength={maxLength}
            autoComplete="off"
            {...invalidProps(props)}
          />
        </div>
        {!readOnly ? <RefillButton label={`Regenerate slug from ${fromField}`} onRefill={slug.refill} className={classNames?.button} /> : null}
      </div>
      {maxLength ? <CharCount length={text.length} max={maxLength} className={classNames?.hint} /> : null}
    </div>
  )
}
