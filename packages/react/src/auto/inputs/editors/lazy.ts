import { useEffect, useState } from "react"

/** What to tell the app when an editor cannot be loaded. */
export interface EditorNeeds {
  /** Names the editor, so it is said once however many inputs use it. */
  key: string
  /** What stops working, as a sentence without a full stop: "The code, JSON and XML inputs could not load CodeMirror". */
  problem: string
  /** The packages to install, as one `npm install` argument list. */
  install: string
}

/** An editor loaded on first use, and what a component needs to draw it or fall back. */
export interface LazyEditor<T> {
  /** `editor` is null while it loads and when it could not be loaded; `failed` tells the two apart. */
  useEditor: () => { editor: T | null; failed: boolean }
}

/** Said once per input kind for the life of the page, so a form with ten code fields says it once. */
const said = new Set<string>()

/** The console line for a missing editor: names what is missing and the command that installs it. */
export function reportMissingEditor(needs: EditorNeeds, cause: unknown): void {
  if (said.has(needs.key)) return
  said.add(needs.key)
  const reason = cause instanceof Error ? ` (${cause.message})` : ""
  console.warn(`[supatype] ${needs.problem}${reason}. Install it with: npm install ${needs.install}`)
}

/**
 * An editor loaded by a dynamic import the first time an input that needs it is drawn, so an app
 * whose forms hold no such field downloads none of it. The import runs once; every later draw
 * reads the result at once. A failed import is remembered and reported once, and the input falls
 * back to a plain text box.
 */
export function lazyEditor<T>(load: () => Promise<T>, needs: EditorNeeds): LazyEditor<T> {
  let loaded: T | null = null
  let failed = false
  let pending: Promise<void> | null = null

  const start = (): Promise<void> => {
    pending ??= load().then(
      (editor) => { loaded = editor },
      (cause: unknown) => { failed = true; reportMissingEditor(needs, cause) },
    )
    return pending
  }

  const useEditor = (): { editor: T | null; failed: boolean } => {
    const [, redraw] = useState(0)
    useEffect(() => {
      if (loaded !== null || failed) return
      let mounted = true
      void start().then(() => { if (mounted) redraw((n) => n + 1) })
      return () => { mounted = false }
    }, [])
    return { editor: loaded, failed }
  }
  return { useEditor }
}
