import type { BlockEntry, EditorBlockType } from "./block-types.js"

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value)

/**
 * The text a block field shows on a card: the string itself, or for a localised value
 * (`{ en: "Hello" }`) the entry for `locale` when it has text, else the first entry with any.
 */
export function previewText(value: unknown, locale?: string): string {
  if (typeof value === "string") return value.trim()
  if (!isRecord(value)) return ""
  const wanted = locale === undefined ? undefined : value[locale]
  if (typeof wanted === "string" && wanted.trim() !== "") return wanted.trim()
  const first = Object.values(value).find((entry): entry is string => typeof entry === "string" && entry.trim() !== "")
  return first === undefined ? "" : first.trim()
}

/** What a block's card shows: its kind's label, an optional glyph, and the title and subtitle its preview names. */
export interface BlockCardText {
  label: string
  glyph: string
  title: string
  subtitle: string
}

/** The glyph drawn when a block kind names no short icon. */
export const DEFAULT_BLOCK_GLYPH = "▤"

/** The icon when it is a glyph or emoji of at most two characters, else the default. */
export function blockGlyph(type: EditorBlockType | undefined): string {
  const icon = type?.icon
  return icon !== undefined && icon !== "" && [...icon].length <= 2 ? icon : DEFAULT_BLOCK_GLYPH
}

/** The card text for `block`. A kind the editor was not told about is labelled with its type name. */
export function blockCardText(block: BlockEntry, types: readonly EditorBlockType[], locale?: string): BlockCardText {
  const type = types.find((candidate) => candidate.name === block.type)
  const field = (name: string | undefined): string => (name === undefined ? "" : previewText(block.data[name], locale))
  return {
    label: type?.label ?? block.type,
    glyph: blockGlyph(type),
    title: field(type?.preview?.title),
    subtitle: field(type?.preview?.subtitle),
  }
}
