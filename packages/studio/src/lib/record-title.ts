import type { ModelConfig } from "../config.js"
import { modelKeyColumns } from "./list-order.js"
import { getLocalizedFieldValue } from "./localized-field.js"

/**
 * The column Studio calls a record: the first list column that is not part of the primary key
 * (list columns usually start with the id, which names nothing), or the first column when every
 * one is a key column. Absent when the model lists none.
 */
export function recordTitleColumn(model: ModelConfig): string | undefined {
  const keys = modelKeyColumns(model)
  return model.listColumns.find((column) => !keys.includes(column)) ?? model.listColumns[0]
}

/** The record's first list column's value, or null where that names nothing. */
export function namedRecordTitle(
  model: ModelConfig,
  values: Record<string, unknown>,
  currentLocale: string,
  defaultLocale: string,
): string | null {
  const column = recordTitleColumn(model)
  const field = model.fields.find((f) => f.name === column)
  if (column === undefined || field === undefined) return null
  const value = getLocalizedFieldValue(values[column], field.localized, currentLocale, defaultLocale)
  return typeof value === "string" && value.trim() !== "" ? value : null
}

/** What the record is called: its name, or "this post" and the like. */
export function recordTitle(
  model: ModelConfig,
  values: Record<string, unknown>,
  currentLocale: string,
  defaultLocale: string,
): string {
  return namedRecordTitle(model, values, currentLocale, defaultLocale) ?? `this ${model.label.toLowerCase()}`
}
