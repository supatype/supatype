import React from "react"
import { type FieldInputProps, inputId, invalidProps } from "./contract.js"
import { useAutoParts } from "../parts.js"
import { slugifyInput } from "../lib/slugify.js"
import { readScalarFromRecord } from "../lib/read-record-scalar.js"
import { DerivedRow } from "./field-parts.js"
import { useDerivedField } from "./hooks/use-derived-field.js"
import { textOf } from "../lib/text.js"

/** A slug, made from another field (the title by default) until the editor types their own. */
export function SlugInput(props: FieldInputProps): React.ReactElement {
  const { config, value, readOnly, record, currentLocale, defaultLocale, className, classNames } = props
  const { Input } = useAutoParts()
  const fromField = config.options?.from ?? "title"
  const text = textOf(value)
  const maxLength = config.validation?.maxLength
  const slug = useDerivedField(slugifyInput(readScalarFromRecord(record, fromField, currentLocale, defaultLocale)), props)

  return (
    <DerivedRow className={className} classNames={classNames} readOnly={readOnly} text={text} max={maxLength} refill={{ label: `Regenerate slug from ${fromField}`, onRefill: slug.refill }}>
      <Input
        id={inputId(config)} type="text" className={classNames?.control} value={text} autoComplete="off"
        onChange={(e) => { slug.type(e.target.value) }}
        readOnly={readOnly} required={config.required} maxLength={maxLength}
        {...invalidProps(props)}
      />
    </DerivedRow>
  )
}
