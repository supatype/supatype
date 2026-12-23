import { createCommand, type NodeKey } from "lexical"

/** Opens the dialog that inserts an image. The slash menu's Image sends it; the image plugin answers. */
export const OPEN_IMAGE_DIALOG_COMMAND = createCommand<void>("SUPATYPE_OPEN_IMAGE_DIALOG")

/** Opens the dialog that inserts an embed. The slash menu's Embed sends it; the embed plugin answers. */
export const OPEN_EMBED_DIALOG_COMMAND = createCommand<void>("SUPATYPE_OPEN_EMBED_DIALOG")

/** Opens the menu of the block with this key: move, duplicate, delete, turn into. */
export const OPEN_BLOCK_MENU_COMMAND = createCommand<NodeKey>("SUPATYPE_OPEN_BLOCK_MENU")
