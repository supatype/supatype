/**
 * How much of a value there is, in the same unit the column's `CHECK` counts: characters for text,
 * plain-text characters for a rich text document. Collections are deliberately absent: items are
 * counted by the bounds check itself, so a stale `maxLength` that reaches an array cannot quietly
 * become an item count.
 */

/** True for a JSON object: not null, not an array. */
export function isJsonObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

/** Plain text of a lexical document, mirroring `_supatype.richtext_text` in the database. */
function richTextLength(value: object): number | undefined {
  let total = 0
  let sawText = false
  const walk = (node: unknown): void => {
    if (Array.isArray(node)) {
      node.forEach(walk)
      return
    }
    if (!isJsonObject(node)) return
    if (typeof node["text"] === "string") {
      total += node["text"].length
      sawText = true
    }
    walk(node["children"])
    walk(node["root"])
  }
  walk(value)
  return sawText || (isJsonObject(value) && value["root"] !== undefined) ? total : undefined
}

/** The length of a text or rich text value, or undefined for anything else. */
export function lengthOf(value: unknown): number | undefined {
  if (typeof value === "string") return value.length
  if (typeof value === "object" && value !== null) return richTextLength(value)
  return undefined
}
