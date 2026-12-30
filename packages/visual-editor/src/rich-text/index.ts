import type { EditContext } from "../edit-context.js"
import { CaretRequest } from "./caret.js"
import { EditSession } from "./edit-session.js"
import { MountRegistry } from "./mounts.js"
import { installPageTheme } from "./page-theme.js"

/** A running rich text editor over a page's mounts. */
export interface RichTextHandle {
  stop(): void
}

/**
 * Edit the rich text of the page in place. Every `[data-supatype-richtext]` mount, present now or
 * added later, becomes an editor over the site's own element until `stop` is called. The module the
 * bridge loads lazily when Studio turns editing on.
 */
export function startRichText(ctx: EditContext): RichTextHandle {
  const uninstallTheme = installPageTheme()
  // Listens before any session does, so a session hearing a selection finds it already noted.
  const caret = new CaretRequest(ctx)
  const registry = new MountRegistry((element, loc) => {
    const session = new EditSession({ ctx, element, loc, caret })
    session.start()
    return session
  }, (element) => ctx.holds(element))
  registry.start()
  return {
    stop() {
      registry.stop()
      caret.stop()
      uninstallTheme()
    },
  }
}

export type { EditContext, LiveData } from "../edit-context.js"
