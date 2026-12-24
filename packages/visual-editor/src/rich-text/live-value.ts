import { isNodeStep } from "@supatype/client/bindings"
import { pickLocale } from "@supatype/common/richtext"
import { isRecord } from "@supatype/types/lexical"
import type { LiveData } from "../edit-context.js"
import type { FieldLocation } from "../field-location.js"

/** True for a saved editor document: an object whose `root` is a Lexical root node. */
export function isEditorDocument(value: unknown): value is Record<string, unknown> {
  return isRecord(value) && isRecord(value["root"]) && value["root"]["type"] === "root"
}

/** The block a path step names inside `container`, or undefined. A node step never names one here. */
function stepInto(container: unknown, step: NonNullable<FieldLocation["path"]>[number]): unknown {
  if (isNodeStep(step) || !Array.isArray(container)) return undefined
  return container[step.index]
}

/** The fields of the block `path` names, walking each step's list in the block that holds it. A block is stored as `{ type, data }`. */
function fieldsAt(data: Record<string, unknown>, path: NonNullable<FieldLocation["path"]>): Record<string, unknown> | null {
  let fields = data
  for (const step of path) {
    const block = stepInto(fields[step.field], step)
    if (!isRecord(block) || !isRecord(block["data"])) return null
    fields = block["data"]
  }
  return fields
}

/** The stored value at `loc`, before any language is picked. */
function storedAt(data: Record<string, unknown>, loc: FieldLocation): unknown {
  if (loc.path === undefined) return data[loc.field]
  if (loc.sub === undefined) return undefined
  return fieldsAt(data, loc.path)?.[loc.sub]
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
