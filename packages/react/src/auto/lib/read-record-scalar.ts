import { isJsonObject } from "@supatype/common/record-checks"
import { lexicalText } from "./rich-text-plain.js"

/** True for a saved rich text document, `{ root: ... }`, which is not a `{ [locale]: ... }` map. */
function isDocument(value: unknown): boolean {
  return isJsonObject(value) && typeof value["root"] === "object" && value["root"] !== null
}

/** A value that reads as one line: text, a number, a date, or a rich text document's words. */
function lineOf(value: unknown): string {
  if (typeof value === "string" || typeof value === "number" || typeof value === "bigint") return String(value)
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? "" : value.toISOString()
  return isDocument(value) ? lexicalText(value).trim() : ""
}

/** A field of a draft record as one line of text, for cross-field previews: a localized one is read in the current locale, then the default's. */
export function readScalarFromRecord(
  record: Record<string, unknown> | undefined,
  field: string,
  locale?: string,
  defaultLocale?: string,
): string {
  const v = record?.[field]
  const line = lineOf(v)
  if (line !== "" || !isJsonObject(v) || isDocument(v) || !locale || !defaultLocale) return line
  return lineOf(v[locale] ?? v[defaultLocale])
}
