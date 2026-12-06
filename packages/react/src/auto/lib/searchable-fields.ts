import type { ModelDetails, ModelFieldWidget } from "@supatype/common/model-details"

/** Widgets whose column holds plain text, the only kind a substring match applies to. */
const TEXT_WIDGETS: ReadonlySet<ModelFieldWidget> = new Set(["text", "textarea", "slug", "email", "url", "derivedText", "color"])

/**
 * The fields a text search matches on: the model's search fields that hold plain text. A number,
 * an option, rich text or a link is left out rather than failing the whole search, and so is a
 * translated field, whose column is JSON per language.
 */
export function searchableFields(details: ModelDetails): string[] {
  return details.searchFields.filter((name) => {
    const field = details.fields.find((f) => f.name === name)
    return field !== undefined && TEXT_WIDGETS.has(field.widget) && !field.localized
  })
}
