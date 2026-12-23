import React, { useState } from "react"
import type { BlockTypeConfig, FieldConfig } from "../config.js"
import {
  getLocalizedEditValue,
  getLocalizedFallbackPlaceholder,
  setLocalizedFieldValue,
} from "../lib/localized-field.js"
import { DisclosureButton } from "../components/ui.js"
import { FieldWidget, type WidgetProps } from "./FieldWidget.js"
import { editedInPlace } from "./block-in-place.js"

/** A block as Studio and the editor each hold it: a type and its fields, and whatever else the entry carries. */
export interface BlockShape {
  type: string
  data: Record<string, unknown>
}

/** `block` with `fieldName` set to `fieldValue`, in the editing locale when its type declares the field. */
export function blockWithField<T extends BlockShape>(
  block: T,
  field: { name: string; config: FieldConfig | undefined; locale: string },
  fieldValue: unknown,
): T {
  const { name, config, locale } = field
  const stored = config === undefined ? fieldValue : setLocalizedFieldValue(block.data[name], config.localized, locale, fieldValue)
  return { ...block, data: { ...block.data, [name]: stored } }
}

interface FieldRowsProps {
  block: BlockShape
  fields: readonly FieldConfig[]
  onField: (fieldName: string, value: unknown) => void
  field: Pick<WidgetProps, "readOnly" | "currentLocale" | "defaultLocale">
}

/** One widget for each of `fields`, each in the editing locale. */
function FieldRows({ block, fields, onField, field }: FieldRowsProps): React.ReactElement {
  const { readOnly, currentLocale = "en", defaultLocale = "en" } = field
  return (
    <>
      {fields.map((fieldConfig) => (
        <FieldWidget
          key={`${fieldConfig.name}-${currentLocale}`}
          config={fieldConfig}
          value={getLocalizedEditValue(block.data[fieldConfig.name], fieldConfig.localized, currentLocale)}
          localePlaceholder={getLocalizedFallbackPlaceholder(block.data[fieldConfig.name], fieldConfig.localized, currentLocale, defaultLocale)}
          onChange={(val) => { onField(fieldConfig.name, val) }}
          readOnly={readOnly}
          currentLocale={currentLocale}
          defaultLocale={defaultLocale}
        />
      ))}
    </>
  )
}

/** Every field behind a small disclosure, for the block whose settings list holds nothing or less than all of them. */
function AllFields(props: FieldRowsProps & { label: string }): React.ReactElement {
  const [open, setOpen] = useState(false)
  return (
    <div className="mt-3 border-t border-border pt-2">
      <DisclosureButton open={open} data-all-fields-toggle className="text-xs text-muted-foreground hover:text-foreground" onClick={() => { setOpen(!open) }}>
        {props.label}
      </DisclosureButton>
      {open && <div data-all-fields className="pt-2"><FieldRows {...props} /></div>}
    </div>
  )
}

/**
 * The fields of one block's type, each in the editing locale: a localised sub-field shows the
 * current locale's value with the default's as its placeholder. `onField` gets the field's name and
 * the raw widget value; the caller writes it back with `blockWithField`. With `inPlace`, the block's
 * body is edited on the page, so only the fields it does not edit there are listed, and the rest
 * wait behind "All fields".
 */
export function BlockFieldList({ block, blockType, onField, field, inPlace = false }: {
  block: BlockShape
  blockType: BlockTypeConfig
  onField: (fieldName: string, value: unknown) => void
  field: Pick<WidgetProps, "readOnly" | "currentLocale" | "defaultLocale">
  inPlace?: boolean
}): React.ReactElement {
  const rows = { block, onField, field }
  if (!inPlace) return <div className="p-3"><FieldRows {...rows} fields={blockType.fields} /></div>
  const settings = blockType.fields.filter((config) => !editedInPlace(config, block.data[config.name]))
  return (
    <div className="p-3">
      {settings.length > 0 ? <div data-block-settings><FieldRows {...rows} fields={settings} /></div> : <p className="text-xs text-muted-foreground">Edit this block's text on the page.</p>}
      {settings.length < blockType.fields.length && <AllFields {...rows} fields={blockType.fields} label="All fields" />}
    </div>
  )
}
