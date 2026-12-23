import { createCommand, type NodeKey } from "lexical"

/** Opens the dialog that inserts an image. The slash menu's Image sends it; the image plugin answers. */
export const OPEN_IMAGE_DIALOG_COMMAND = createCommand<void>("SUPATYPE_OPEN_IMAGE_DIALOG")

/** Opens the dialog that inserts an embed. The slash menu's Embed sends it; the embed plugin answers. */
export const OPEN_EMBED_DIALOG_COMMAND = createCommand<void>("SUPATYPE_OPEN_EMBED_DIALOG")

/** Opens the menu of the block with this key: move, duplicate, delete, turn into. */
export const OPEN_BLOCK_MENU_COMMAND = createCommand<NodeKey>("SUPATYPE_OPEN_BLOCK_MENU")

/**
 * What the insert menu opens for. `key` is the block it opens beside. `place` says where the pick
 * goes: at the caret, or on a new line after that block. `group` keeps only the commands under that
 * heading, as the toolbar's Insert block button does with "Blocks".
 */
export interface InsertMenuRequest {
  key: NodeKey
  place: "caret" | "after"
  group?: string
  /** The button that asked, when the menu should open under it rather than beside the block. */
  from?: HTMLElement
}

/** Opens the menu of things to insert at the caret. The toolbar, the empty line's plus and the appender send it. */
export const OPEN_INSERT_MENU_COMMAND = createCommand<InsertMenuRequest>("SUPATYPE_OPEN_INSERT_MENU")

/** Opens the fields popover of the block node with this key, when the editor was given a form for blocks. */
export const OPEN_BLOCK_POPOVER_COMMAND = createCommand<NodeKey>("SUPATYPE_OPEN_BLOCK_POPOVER")

/** Opens the dialog that sets, changes or removes the link on the selected text. The floating toolbar's Link sends it; the link dialog plugin answers. */
export const OPEN_LINK_DIALOG_COMMAND = createCommand<void>("SUPATYPE_OPEN_LINK_DIALOG")
