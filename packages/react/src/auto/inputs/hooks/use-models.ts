import React from "react"
import type { ModelDetails, ModelFieldDetails } from "@supatype/common/model-details"
import { ModelDetailsContext } from "../../model-details-context.js"

const NO_MODELS: readonly ModelDetails[] = []

/** Every model the provider was given, or none: an input that can do without them asks here, not in `useModelDetails`, which throws. */
export function useModels(): readonly ModelDetails[] {
  const reading = React.useContext(ModelDetailsContext)
  return reading?.ok === true ? reading.lookup.models : NO_MODELS
}

/** The model a field's `target` names, by table or model name. */
export function findModel(models: readonly ModelDetails[], name: unknown): ModelDetails | undefined {
  return models.find((m) => m.tableName === name || m.name === name)
}

/** True for the "many" side of a one-to-many relation, which has no column of its own. */
export function isHasMany(field: ModelFieldDetails): boolean {
  return field.widget === "multirelation" && field.options?.cardinality === "hasMany"
}

/** The column a belongs-to relation is written to; undefined for any other field. */
export function foreignKeyColumn(field: ModelFieldDetails): string | undefined {
  if (field.widget !== "relation" || field.options?.cardinality !== "belongsTo") return undefined
  const fk = field.options.foreignKey
  return typeof fk === "string" && fk !== "" ? fk : `${field.name}_id`
}
