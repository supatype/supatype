import { useState } from "react"
import { holdEdits } from "../lib/held-edits.js"
import { markPageWrite } from "../lib/page-writes.js"
import { pickColumns, unsavedColumns } from "../lib/unsaved.js"
import { useAutosave, type Autosave } from "./useAutosave.js"
import type { Updater } from "./useLatestState.js"

/** A form and the way it is written, as auto save and Undo need them. */
export interface SavedForm {
  enabled: boolean
  /** The form differs from what is saved. */
  dirty: boolean
  values: Record<string, unknown>
  valuesRef: { current: Record<string, unknown> }
  baselineRef: { current: Record<string, unknown> | null }
  /** Change several values at once, as an edit. */
  restore: (values: Record<string, unknown>) => void
  /** Columns a save never sends. */
  skip: () => readonly string[]
  check: (values: Record<string, unknown>, changed: readonly string[]) => string | null
  /** Where changes are kept if they cannot be saved; null for a form with no saved record. */
  keptKey: () => string | null
  /** Write what differs; false when it was not saved. */
  write: () => Promise<boolean>
}

export interface SavedFormState {
  autosave: Autosave
  /** Puts back the values from before the last auto save and saves that; null when there is nothing to put back. */
  undo: (() => void) | null
  /** Drop the Undo, after a save made another way. */
  forgetUndo: () => void
  /** Leaving now would drop something, so whoever leaves asks first. */
  leaveAsks: boolean
  /** Drop what is unsaved and stop saving it: the person chose to leave without saving. */
  forget: () => void
}

export function useSavedForm(form: SavedForm): SavedFormState {
  const [before, setBefore] = useState<Record<string, unknown> | null>(null)
  const changed = (): string[] => unsavedColumns(form.baselineRef.current, form.valuesRef.current, form.skip())
  const autosave = useAutosave({
    values: form.values,
    current: () => form.valuesRef.current,
    pending: () => form.keptKey() !== null && changed().length > 0,
    blocked: () => form.check(form.valuesRef.current, changed()),
    save: async () => {
      const previous = pickColumns(form.baselineRef.current, changed())
      const saved = await form.write()
      if (saved) setBefore(previous)
      return saved
    },
    lost: () => {
      const key = form.keptKey()
      if (key !== null) holdEdits(key, pickColumns(form.valuesRef.current, changed()))
    },
  }, form.enabled)

  const undo = (): void => {
    if (before === null) return
    // Editors that read their value only as they mount (rich text) are remounted for these.
    Object.values(before).forEach(markPageWrite)
    form.restore(before)
    setBefore(null)
    // The save this asks for is itself an auto save: its own Undo would only redo what was just undone.
    void autosave.flush().then(() => { setBefore(null) })
  }
  return {
    autosave,
    undo: before !== null && form.enabled ? undo : null,
    forgetUndo: () => { setBefore(null) },
    leaveAsks: form.dirty && !(autosave.enabled && autosave.waiting === null),
    forget: () => { void autosave.suspend() },
  }
}
