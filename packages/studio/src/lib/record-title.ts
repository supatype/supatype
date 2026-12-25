import type { ModelConfig } from "../config.js"
import { modelKeyColumns } from "./list-order.js"

/**
 * The column Studio calls a record: the first list column that is not part of the primary key
 * (list columns usually start with the id, which names nothing), or the first column when every
 * one is a key column. Absent when the model lists none.
 */
export function recordTitleColumn(model: ModelConfig): string | undefined {
  const keys = modelKeyColumns(model)
  return model.listColumns.find((column) => !keys.includes(column)) ?? model.listColumns[0]
}
