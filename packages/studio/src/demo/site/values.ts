import type { RichTextProps } from "@supatype/react"

/** The values of a record or a block, as the editor sends them: nothing is assumed about them. */
export type Values = Record<string, unknown>

/** A text field's value, or an empty string. */
export function textOf(values: Values, name: string): string {
  const value = values[name]
  return typeof value === "string" ? value : ""
}

function isDocument(value: unknown): value is NonNullable<RichTextProps["content"]> {
  return typeof value === "object" && value !== null && "root" in value
}

/** A rich text field's saved document, or null. */
export function documentOf(value: unknown): RichTextProps["content"] {
  return isDocument(value) ? value : null
}
