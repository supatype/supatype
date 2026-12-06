import type { ModelDetails } from "@supatype/common/model-details"

/** The words a table uses for one record and for many. */
export interface ModelWords {
  one: string
  many: string
}

function wordOr(word: string | null, fallback: string): string {
  return word === null || word === "" ? fallback : word
}

/**
 * The model's own words for one record and for many, with the model name as the only fallback.
 * The one place the table reads a display name from, so a later change to where those names come
 * from is a change to this function alone.
 */
export function modelWords(details: ModelDetails): ModelWords {
  return { one: wordOr(details.label, details.name), many: wordOr(details.labelPlural, details.name) }
}
