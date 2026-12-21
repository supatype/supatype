import { createCommand } from "lexical"

/** Opens the dialog that inserts an image. The slash menu's Image sends it; the image plugin answers. */
export const OPEN_IMAGE_DIALOG_COMMAND = createCommand<void>("SUPATYPE_OPEN_IMAGE_DIALOG")
