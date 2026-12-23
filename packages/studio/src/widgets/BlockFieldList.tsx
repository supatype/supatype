import React from "react"
import type { BlockTypeConfig, FieldConfig } from "../config.js"
import {
  getLocalizedEditValue,
  getLocalizedFallbackPlaceholder,
  setLocalizedFieldValue,
} from "../lib/localized-field.js"
import { FieldWidget, type WidgetProps } from "./FieldWidget.js"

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

/** `blockType` with every field stored as a plain value: a block in a document that is already one language. */
export function plainBlockType(blockType: BlockTypeConfig): BlockTypeConfig {
  return { ...blockType, fields: blockType.fields.map((f) => ({ ...f, localized: false })) }
}

/**
 * The fields of one block's type, each in the editing locale: a localised sub-field shows the
 * current locale's value with the default's as its placeholder. `onField` gets the field's name and
 * the raw widget value; the caller writes it back with `blockWithField`.
 */
export function BlockFieldList({ block, blockType, onField, field }: {
  block: BlockShape
  blockType: BlockTypeConfig
  onField: (fieldName: string, value: unknown) => void
  field: Pick<WidgetProps, "readOnly" | "currentLocale" | "defaultLocale">
}): React.ReactElement {
  const { readOnly, currentLocale = "en", defaultLocale = "en" } = field
  return (
    <div className="p-3">
      {blockType.fields.map((fieldConfig) => (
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
    </div>
  )
}
