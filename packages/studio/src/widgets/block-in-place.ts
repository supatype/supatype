import type { FieldConfig } from "../config.js"
import { widgetFor } from "../lib/widget-input.js"

/** The plain text kinds a block's body types into in place, as one line. */
export const SHORT_TEXT = new Set<string>(["text", "email", "url", "uuid", "slug"])

/** The kinds a block's body draws as an editor of their own, not as a line of label and value. */
const IN_PLACE_KINDS = new Set<string>([...SHORT_TEXT, "textarea", "richtext", "image", "blocks"])

/**
 * Whether the block's body edits this field on the page itself. The sidebar's Block tab holds
 * settings, so it leaves these out: a field is listed there only when the body shows it as a plain value.
 */
export function editedInPlace(config: FieldConfig, value: unknown): boolean {
  if (config.withheld === true || config.withheld === "unknown") return false
  return IN_PLACE_KINDS.has(widgetFor(config, value))
}
