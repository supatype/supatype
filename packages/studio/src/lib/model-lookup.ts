import type { ModelConfig } from "../config.js"

/** The model that describes `table`, or undefined for a table no model describes. */
export function modelForTable<M extends Pick<ModelConfig, "tableName">>(models: readonly M[], table: string | undefined): M | undefined {
  return models.find((m) => m.tableName === table)
}
