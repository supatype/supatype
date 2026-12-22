import type { BlockTypeConfig, FieldConfig } from "../config.js"
import type { BlockEntry } from "./block-ops.js"
import { isJsonObject } from "./json.js"
import { getLocalizedEditValue, lexicalPlainText } from "./localized-field.js"
import { parseStorageRef, type StorageRef } from "./storage-ref.js"

/** Which of a block type's own fields its card shows, as the engine lists them under `blockTypes`. */
export interface BlockPreviewHint {
  title?: string
  subtitle?: string
  media?: string
}

/** What a block's card says about it: text from its own fields, and an image. */
export interface BlockSummary {
  title?: string
  subtitle?: string
  media?: StorageRef
  /** True when something shown is the default locale's, because this locale has none of its own. */
  fallback: boolean
}

/** Rich text and Markdown are cut to this many characters of plain text. */
const LONG_TEXT_CHARS = 80

function isEmpty(value: unknown): boolean {
  return value === null || value === undefined || (typeof value === "string" && value.trim() === "")
}

/** Markdown with its markers taken out, so a heading reads as words. */
function markdownText(source: string): string {
  return source.replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1").replace(/[#*_`>~]/g, "")
}

function collapsed(text: string): string {
  return text.replace(/\s+/g, " ").trim()
}

/** A value as one line of text, or null when it has none. Rich text and Markdown are cut short. */
function textOf(value: unknown, widget: FieldConfig["widget"]): string | null {
  if (typeof value === "number") return String(value)
  const long = widget === "richtext" || widget === "textarea"
  const raw = typeof value === "string" ? (long ? markdownText(value) : value) : lexicalPlainText(value)
  const text = collapsed(raw)
  if (text === "") return null
  return long && text.length > LONG_TEXT_CHARS ? `${text.slice(0, LONG_TEXT_CHARS)}...` : text
}

/** `field`'s value in this block, in `locale`, else the default locale's (then `fallback` is true). */
function valueIn(
  block: BlockEntry,
  field: FieldConfig,
  locales: { current: string; fallback: string },
): { value: unknown; fallback: boolean } {
  const raw = block.data[field.name]
  const own = getLocalizedEditValue(raw, field.localized, locales.current)
  if (!field.localized || !isEmpty(own) || !isJsonObject(raw)) return { value: own, fallback: false }
  // Not `getLocalizedFieldValue`: it keeps an empty string in the current locale, and that is no value here.
  const inherited = getLocalizedEditValue(raw, true, locales.fallback)
  return { value: inherited, fallback: !isEmpty(inherited) }
}

/**
 * What a block's card shows from the hint on its type: the title and subtitle as text, the media as a
 * storage reference. A hint naming no field the type declares, or a field with nothing in it, adds
 * nothing. A localized field is read in `locale` and falls back to `defaultLocale`.
 */
export function blockSummary(
  block: BlockEntry,
  blockType: Pick<BlockTypeConfig, "fields" | "preview"> | undefined,
  locale: string,
  defaultLocale: string,
): BlockSummary {
  const hint = blockType?.preview
  const summary: BlockSummary = { fallback: false }
  if (blockType === undefined || hint === undefined) return summary
  const locales = { current: locale, fallback: defaultLocale }
  const read = (name: string | undefined): { field: FieldConfig; value: unknown; fallback: boolean } | null => {
    const field = blockType.fields.find((f) => f.name === name)
    return field === undefined ? null : { field, ...valueIn(block, field, locales) }
  }
  for (const key of ["title", "subtitle"] as const) {
    const found = read(hint[key])
    const text = found === null ? null : textOf(found.value, found.field.widget)
    if (found === null || text === null) continue
    summary[key] = text
    summary.fallback ||= found.fallback
  }
  const media = read(hint.media)
  const ref = media === null ? null : parseStorageRef(media.value)
  if (media !== null && ref !== null) {
    summary.media = ref
    summary.fallback ||= media.fallback
  }
  return summary
}
