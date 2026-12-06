import { useEffect, useState } from "react"
import { installHint, type Feature } from "./peers.js"

/** What to tell the app when an editor cannot be loaded. */
export interface EditorNeeds {
  /** The feature that is missing: said once however many inputs use it, and named with every package it needs. */
  feature: Feature
  /** What stops working, as a sentence without a full stop: "The code, JSON and XML inputs could not load CodeMirror". */
  problem: string
}

/** An editor loaded on first use. `current` is null while it loads and when it could not be loaded. */
export interface LazyEditor<T> {
  current: () => T | null
  load: () => Promise<void>
}

/** Every load an input has started, so a test can wait for them instead of for the clock. */
const started = new Set<Promise<void>>()

/** Settles when every editor load started so far has finished, whether it loaded or failed. */
export async function editorsSettled(): Promise<void> {
  await Promise.all(Array.from(started))
}

/** Said once per input kind for the life of the page, so a form with ten code fields says it once. */
const said = new Set<string>()

/** How an app switches the editors on, said with every hint that the editors were never passed. */
const SWITCH_ON = 'Then switch the editors on: import { editors } from "@supatype/react/auto/editors" and pass it as <AutoPartsProvider editors={editors}>.'

/**
 * The console line for a missing editor: names what is missing and the command that installs it.
 * When the app never passed the editors (`switchOn`), it also says what to import and where to pass it.
 */
export function reportMissingEditor(needs: EditorNeeds, cause: unknown, switchOn = false): void {
  if (said.has(needs.feature)) return
  said.add(needs.feature)
  const reason = cause instanceof Error ? ` (${cause.message})` : ""
  const next = switchOn ? ` ${SWITCH_ON}` : ""
  console.warn(`[supatype] ${needs.problem}${reason}. Install it with: ${installHint(needs.feature)}.${next}`)
}

/**
 * An editor loaded by a dynamic import the first time an input that needs it is drawn, so an app
 * whose forms hold no such field downloads none of it. The import runs once; every later draw
 * reads the result at once. A failed import is remembered and reported once, and the input falls
 * back to a plain text box.
 */
export function lazyEditor<T>(load: () => Promise<T>, needs: EditorNeeds): LazyEditor<T> {
  let loaded: T | null = null
  let pending: Promise<void> | null = null

  const start = (): Promise<void> => {
    pending ??= load().then(
      (editor) => { loaded = editor },
      (cause: unknown) => { reportMissingEditor(needs, cause) },
    )
    started.add(pending)
    return pending
  }
  return { current: () => loaded, load: start }
}

/**
 * The editor `lazy` loads, or null while it loads, when it could not be loaded, and when the app
 * passed no editors (`lazy` undefined), which is said once in the console.
 */
export function useLoadedEditor<T>(lazy: LazyEditor<T> | undefined, needs: EditorNeeds): T | null {
  const [, redraw] = useState(0)
  useEffect(() => {
    if (lazy === undefined) {
      reportMissingEditor({ ...needs, problem: `${needs.problem}, because no editors were passed` }, undefined, true)
      return
    }
    if (lazy.current() !== null) return
    let mounted = true
    void lazy.load().then(() => { if (mounted) redraw((n) => n + 1) })
    return () => { mounted = false }
  }, [lazy, needs])
  return lazy?.current() ?? null
}
