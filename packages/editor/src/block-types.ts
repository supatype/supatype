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

/** What a host draws a block node's body from. */
export interface RenderBlockArgs {
  block: BlockEntry
  /** True while the block is the selected node. */
  selected: boolean
  /** False in a read-only editor: the body shows its values and edits none. */
  editable: boolean
  /** Call with the whole next entry, as a field typed into the body changes it. */
  onChange: (next: BlockEntry) => void
}

/**
 * Draws a block node's body in the document, as it will read, in place of the summary card. The
 * editor draws the block's toolbar and selection around it.
 */
export type RenderBlock = (args: RenderBlockArgs) => ReactNode

/** The block node that has just become the selected node. */
export interface SelectedBlockNode {
  /** The node's key: stable while the node lives. */
  key: string
  block: BlockEntry
  onChange: (next: BlockEntry) => void
}

/**
 * Told when a block node becomes the selected node, and with null when none is. A host that passes
 * it shows the block's fields itself, in a sidebar, and the fields popover never opens.
 */
export type OnSelectBlock = (selected: SelectedBlockNode | null) => void
