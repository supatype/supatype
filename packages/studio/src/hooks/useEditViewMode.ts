import { useCallback } from "react"
import { useSearchParams } from "react-router-dom"

/** How a record is edited: as the form, or as its page with a side panel (the canvas). */
export type EditViewMode = "canvas" | "form"

const VIEW_PARAM = "view"

/**
 * The view a record opens in, kept in the URL as `?view=canvas|form` the way `?locale=` is, so a
 * link opens the same view. Without the param a record that can be edited as a canvas opens in it;
 * `?view=form` wins over that default. A record that cannot (a create screen, a model with no
 * blocks field, no preview address) is always the form, whatever the URL says.
 */
export function useEditViewMode(canvasAvailable: boolean): [EditViewMode, (mode: EditViewMode) => void] {
  const [params, setParams] = useSearchParams()
  const mode: EditViewMode = canvasAvailable && params.get(VIEW_PARAM) !== "form" ? "canvas" : "form"
  const setMode = useCallback(
    (next: EditViewMode) => {
      setParams((prev) => new URLSearchParams([...prev.entries()].filter(([key]) => key !== VIEW_PARAM).concat([[VIEW_PARAM, next]])), { replace: true })
    },
    [setParams],
  )
  return [mode, setMode]
}
