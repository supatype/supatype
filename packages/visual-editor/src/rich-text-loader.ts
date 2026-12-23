import type { EditContext } from "./edit-context.js"

/** A running rich text editor, as the lazy module returns it. */
export interface RichTextHandle {
  stop(): void
}

interface RichTextModule {
  startRichText(ctx: EditContext): RichTextHandle
}

/** The package entry the module is imported from when the bridge came from npm. */
const NPM_ENTRY = "@supatype/visual-editor/rich-text"

/**
 * Where this script was loaded from, read once when it runs: `document.currentScript` is only set
 * then. The rich text module is a sibling file of the script tag's bridge.js. Null when this code
 * came from npm and not from a script tag.
 */
const SCRIPT_SRC: string | null = typeof document !== "undefined" && document.currentScript instanceof HTMLScriptElement ? document.currentScript.src : null

function isRichTextModule(value: unknown): value is RichTextModule {
  return typeof value === "object" && value !== null && "startRichText" in value && typeof value.startRichText === "function"
}

/** The address to import the module from: the caller's, else next to the script tag's file, else null for the npm entry. */
export function richTextAddress(url?: string, scriptSrc: string | null = SCRIPT_SRC): string | null {
  if (url !== undefined) return url
  return scriptSrc === null || scriptSrc === "" ? null : new URL("rich-text.js", scriptSrc).href
}

let loaded: Promise<RichTextModule> | null = null

async function importModule(address: string | null): Promise<RichTextModule> {
  const module: unknown = await import(address ?? NPM_ENTRY)
  if (!isRichTextModule(module)) throw new Error("the rich text module has no startRichText")
  return module
}

/** Load the rich text module once and start it on `ctx`. Called only when Studio turns editing on. */
export async function loadRichText(ctx: EditContext, url?: string): Promise<RichTextHandle> {
  loaded ??= importModule(richTextAddress(url)).catch((error: unknown) => {
    loaded = null
    throw error
  })
  return (await loaded).startRichText(ctx)
}

/** The bridge's side of rich text: turn it on and off with `supatype:edit`. */
export interface RichTextHook {
  setEditing(on: boolean): void
}

/**
 * The hook the bridge calls. In `Session`, build it once with the context of the session, call
 * `richText.setEditing(on)` where `edit(on)` starts or ends the page editor, and `setEditing(false)`
 * in `end()`. Nothing is downloaded until the first `setEditing(true)`, and a late load that finds
 * editing already off stops itself.
 */
export function attachRichText(ctx: EditContext, url?: string): RichTextHook {
  let handle: RichTextHandle | null = null
  let wanted = false
  let starting = false
  const stop = (): void => { handle?.stop(); handle = null }
  return {
    setEditing(on) {
      wanted = on
      if (!on) return stop()
      if (handle !== null || starting) return
      starting = true
      loadRichText(ctx, url).then(
        (started) => { starting = false; if (wanted) handle = started; else started.stop() },
        (error: unknown) => { starting = false; console.warn("[supatype] visual editor: rich text editing did not load.", error) },
      )
    },
  }
}
