import { pluralize, singularize } from "./inflect.js"

/** Re-exported so a browser bundle can take every word rule from this one entry, which imports no Node module. */
export { countOf, pluralize, singularize } from "./inflect.js"

/** "blog_post" and "BlogPost" to "Blog Post": words split at underscores and capitals, first letter raised. */
export function humanize(name: string): string {
  return name
    .replace(/_/g, " ")
    .replace(/([A-Z])/g, " $1")
    .trim()
    .replace(/^\w/, (c) => c.toUpperCase())
}

/** The words a project set for a model, either of which may be absent or empty. */
export interface OwnModelLabels {
  readonly label?: string | null | undefined
  readonly labelPlural?: string | null | undefined
}

export interface ModelLabels {
  readonly label: string
  readonly labelPlural: string
}

function setWords(value: string | null | undefined): string | undefined {
  return value === undefined || value === null || value === "" ? undefined : value
}

/**
 * What an app calls one record of a model, and many.
 *
 * The project's own words win where its model meta set them. Otherwise both come from the type
 * name, and a type named in the plural (`Places`, `Children`) is still one record per row, so the
 * singular reads "Create Place" and the plural does not become "Placeses". A plural is inflected
 * from the singular override when only that was set, so `label` alone is enough for most names.
 * An empty string counts as not set: it names nothing.
 */
export function modelLabels(name: string, own: OwnModelLabels = {}): ModelLabels {
  const label = setWords(own.label) ?? singularize(humanize(name))
  return { label, labelPlural: setWords(own.labelPlural) ?? pluralize(label) }
}
