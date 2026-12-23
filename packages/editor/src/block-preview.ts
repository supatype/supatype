import { isRecord } from "@supatype/types/lexical"
import type { BlockEntry, EditorBlockType } from "./block-types.js"

/** The languages a card reads a localised value in: the one being edited, then the project's default. */
export interface PreviewLocale {
  current?: string | undefined
  default?: string | undefined
}

const textIn = (map: Record<string, unknown>, locale: string | undefined): string => {
  const entry = locale === undefined ? undefined : map[locale]
  return typeof entry === "string" ? entry.trim() : ""
}

/**
 * The text a block field shows on a card: the string itself, or for a localised value
 * (`{ en: "Hello" }`) the entry for the current language when it has text, else the default
 * language's, as Studio's own block cards read it. When the host names neither language, the first
 * entry with any text.
 */
export function previewText(value: unknown, locale: PreviewLocale = {}): string {
  if (typeof value === "string") return value.trim()
  if (!isRecord(value)) return ""
  const own = textIn(value, locale.current) || textIn(value, locale.default)
  if (own !== "" || locale.current !== undefined || locale.default !== undefined) return own
  const first = Object.values(value).find((entry): entry is string => typeof entry === "string" && entry.trim() !== "")
  return first === undefined ? "" : first.trim()
}

/** What a block's card shows: its kind's label, an optional glyph, and the title and subtitle its preview names. */
export interface BlockCardText {
  label: string
  glyph: string
  /** The kind's icon name, drawn by the `BlockIcon` part; undefined when the kind names none. */
  icon: string | undefined
  title: string
  subtitle: string
}

/** The glyph drawn when a block kind names no short icon. */
const DEFAULT_BLOCK_GLYPH = "▤"

/** `icon` when it is a glyph or emoji of at most two characters, else the default. */
export function glyphOfIcon(icon: string | undefined): string {
  return icon !== undefined && icon !== "" && [...icon].length <= 2 ? icon : DEFAULT_BLOCK_GLYPH
}

/** The card text for `block`. A kind the editor was not told about is labelled with its type name. */
export function blockCardText(block: BlockEntry, types: readonly EditorBlockType[], locale: PreviewLocale = {}): BlockCardText {
  const type = types.find((candidate) => candidate.name === block.type)
  const field = (name: string | undefined): string => (name === undefined ? "" : previewText(block.data[name], locale))
  return {
    label: type?.label ?? block.type,
    glyph: glyphOfIcon(type?.icon),
    icon: type?.icon !== undefined && type.icon !== "" ? type.icon : undefined,
    title: field(type?.preview?.title),
    subtitle: field(type?.preview?.subtitle),
  }
}
