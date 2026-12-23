import type { ReactNode } from "react"
import type { BlockEntry } from "@supatype/types/lexical"

export type { BlockEntry }

/**
 * Which fields of a block its card in the document shows: each names a field of the block, as the
 * Blocks preview hint does. A localised value (`{ en: "Hello" }`) shows its first non-empty text.
 */
export interface EditorBlockPreview {
  title?: string
  subtitle?: string
  media?: string
}

/** A kind of block the editor can insert, as the schema's block definition names it. */
export interface EditorBlockType {
  /** The block's name, stored as the `type` of each entry. */
  name: string
  label: string
  /** A short glyph or emoji drawn beside the label. Anything longer is not drawn. */
  icon?: string
  preview?: EditorBlockPreview
}

/**
 * Draws the form for a block's fields, in the popover that opens on its card. Call `onChange` with
 * the whole next entry. The editor never imports an admin: this is how a host supplies its fields.
 */
export type RenderBlockFields = (block: BlockEntry, onChange: (next: BlockEntry) => void) => ReactNode
