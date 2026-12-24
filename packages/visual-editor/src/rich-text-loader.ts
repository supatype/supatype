import type { EditContext } from "./edit-context.js"

/** A running rich text editor, as the lazy module returns it. */
export interface RichTextHandle {
  stop(): void
}

interface RichTextModule {
  startRichText(ctx: EditContext): RichTextHandle
}

function isRichTextModule(value: unknown): value is RichTextModule {
  return typeof value === "object" && value !== null && "startRichText" in value && typeof value.startRichText === "function"
}

/**
 * The module beside a script tag's bridge.js, or undefined when the tag has no address. Only the
 * script-tag entry may ask: a site's bundler also runs this package from a classic script, one of
 * its own chunks, which has no rich-text.js next to it.
 */
export function richTextBeside(scriptSrc: string): string | undefined {
  return scriptSrc === "" ? undefined : new URL("rich-text.js", scriptSrc).href
}

let loaded: Promise<RichTextModule> | null = null

async function importModule(address: string | undefined): Promise<RichTextModule> {
  // Two imports, not one of a computed name: a site's bundler has to see the package entry to include it,
  // and must leave a script tag's address for the browser to fetch.
  const module: unknown = address === undefined
    ? await import("@supatype/visual-editor/rich-text")
    : await import(/* webpackIgnore: true */ /* @vite-ignore */ address)
  if (!isRichTextModule(module)) throw new Error("the rich text module has no startRichText")
  return module
}

/** Load the rich text module once and start it on `ctx`. Called only when Studio turns editing on. */
export async function loadRichText(ctx: EditContext, url?: string): Promise<RichTextHandle> {
  loaded ??= importModule(url).catch((error: unknown) => {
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
