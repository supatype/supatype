import { useMemo, useRef } from "react"

export interface EditCount {
  /** Records one edit to the form. */
  edited: () => void
  /** Answers, when asked later, whether the form has been edited since now. */
  mark: () => () => boolean
}

/** Counts a form's edits, so a save that lands knows whether more was typed while it was on its way. */
export function useEditCount(): EditCount {
  const count = useRef(0)
  return useMemo<EditCount>(() => ({
    edited: () => { count.current += 1 },
    mark: () => {
      const at = count.current
      return () => count.current !== at
    },
  }), [])
}
