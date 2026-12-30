import { pickLocale } from "@supatype/common/richtext"
import { isRecord } from "@supatype/types/lexical"
import type { LiveData } from "../edit-context.js"
import { storedAt, type FieldLocation } from "../field-location.js"

/** True for a saved editor document: an object whose `root` is a Lexical root node. */
export function isEditorDocument(value: unknown): value is Record<string, unknown> {
  return isRecord(value) && isRecord(value["root"]) && value["root"]["type"] === "root"
}

/**
 * The document Studio holds at `loc` in the editing language, or null when it has none. A missing
 * translation is not filled from another language: the person starts it empty. The DOM is never read.
 */
export function documentAt(live: LiveData, loc: FieldLocation): Record<string, unknown> | null {
  const picked = pickLocale(storedAt(live.data, loc), live.locale ?? undefined)
  return isEditorDocument(picked) ? picked : null
}

/** The text of a saved document: one line per top-level block, the text runs of a block joined. */
export function plainText(value: unknown): string {
  if (!isRecord(value)) return ""
  const root = value["root"]
  const lines = isRecord(root) && Array.isArray(root["children"]) ? root["children"] : []
  return lines.map(runsOf).join("\n")
}

function runsOf(node: unknown): string {
  if (!isRecord(node)) return ""
  if (typeof node["text"] === "string") return node["text"]
  return Array.isArray(node["children"]) ? node["children"].map(runsOf).join("") : ""
}

/** What a field with no text in `live.locale` shows faded: the default language's text, as the form does. */
export function placeholderText(live: LiveData, loc: FieldLocation): string {
  if (live.defaultLocale === null || live.locale === live.defaultLocale) return ""
  const own = documentAt(live, loc)
  if (own !== null && plainText(own).trim() !== "") return ""
  return plainText(documentAt({ ...live, locale: live.defaultLocale }, loc)).trim()
}
