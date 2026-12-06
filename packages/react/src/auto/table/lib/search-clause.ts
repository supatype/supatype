import type { ModelDetails, ModelFieldWidget } from "@supatype/common/model-details"

/** `text` as a LIKE pattern matching only itself: `\`, `%` and `_` escaped with `\`, LIKE's default escape. */
function likeLiteral(text: string): string {
  return text.replace(/[\\%_]/g, (c) => `\\${c}`)
}

/** A value quoted for a PostgREST logic list, so a comma or parenthesis in it does not split the list. */
function quotedValue(value: string): string {
  return `"${value.replace(/[\\"]/g, (c) => `\\${c}`)}"`
}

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

/**
 * The conditions of an `or` filter matching rows where any of `fields` contains `text`, reading
 * every character of the search literally. Undefined when there is nothing to match.
 */
export function searchClause(fields: readonly string[], text: string): string | undefined {
  if (text === "" || fields.length === 0) return undefined
  const pattern = quotedValue(`%${likeLiteral(text)}%`)
  return fields.map((field) => `${field}.ilike.${pattern}`).join(",")
}
