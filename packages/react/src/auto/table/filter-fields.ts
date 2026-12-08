import type { ModelDetails, ModelFieldDetails } from "@supatype/common/model-details"
import { optionLabel } from "../lib/option-label.js"
import { yesNo } from "../lib/yes-no.js"
import { fieldNamed } from "./columns.js"

/** The values a filter on this field offers, or null when the field has no fixed set to pick from. */
export function filterChoices(field: ModelFieldDetails): { value: string; label: string }[] | null {
  if (field.widget === "boolean") return [{ value: "true", label: yesNo(true) }, { value: "false", label: yesNo(false) }]
  if (field.widget === "select") return (field.options?.values ?? []).map((value) => ({ value, label: optionLabel(value) }))
  return null
}

/** True when a filter control can be drawn for the field: the model marks it filterable and it has a fixed set of values. */
function canFilter(field: ModelFieldDetails): boolean {
  return field.filterable && filterChoices(field) !== null
}

/**
 * The fields that get a filter control. `true` is every field the model marks filterable, `false`
 * none, and a list keeps only those it names. A name that is not a field of the model, or a field that
 * cannot have a control, is an error that says which fields can.
 */
export function filterFields(details: ModelDetails, filterable: boolean | readonly string[] = true): ModelFieldDetails[] {
  if (filterable === false) return []
  if (filterable === true) return details.fields.filter((f) => f.filterable)
  const named = filterable.map((name) => fieldNamed(details, name, name))
  const unfit = named.filter((f) => !canFilter(f))
  if (unfit.length > 0) {
    const can = details.fields.filter(canFilter).map((f) => f.name).join(", ")
    throw new Error(`The filter "${unfit.map((f) => f.name).join('", "')}" cannot have a control on ${details.name}. Fields that can: ${can === "" ? "none" : can}.`)
  }
  return named
}
