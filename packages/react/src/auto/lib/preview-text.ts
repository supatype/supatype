import type { InputFieldConfig } from "../inputs/contract.js"
import { isJsonObject } from "@supatype/common/record-checks"
import { plainTextOf } from "./rich-text-plain.js"
import { yesNo } from "./yes-no.js"

/**
 * A field's saved value as the plain text a read only preview shows. Nothing here reads another
 * table or draws an editor: a link shows its key, rich text its words, a file its address.
 */

function listText(value: readonly unknown[]): string {
  return value.map((item) => scalarText(item)).join(", ")
}

function scalarText(value: unknown): string {
  if (value === null || value === undefined) return ""
  if (typeof value === "string") return value
  if (typeof value === "boolean") return yesNo(value)
  if (typeof value === "number" || typeof value === "bigint") return String(value)
  if (Array.isArray(value)) return listText(value)
  if (isJsonObject(value) && typeof value["url"] === "string") return value["url"]
  return JSON.stringify(value)
}

export function previewText(field: InputFieldConfig, value: unknown): string {
  if (field.widget === "richtext") return plainTextOf(value)
  return scalarText(value)
}
