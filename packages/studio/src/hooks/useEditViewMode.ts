import { useCallback } from "react"
import { useSearchParams } from "react-router-dom"

/** How a record is edited: as a full-screen document (Galley), as the form, or as its page with a side panel (the canvas). */
export type EditViewMode = "galley" | "canvas" | "form"

/** The views a record can be edited in. The form always can. */
export interface EditViewsOffered {
  galley: boolean
  canvas: boolean
}

const VIEW_PARAM = "view"

/**
 * The view a record opens in, kept in the URL as `?view=galley|canvas|form` the way `?locale=` is,
 * so a link opens the same view. A view named in the URL wins when the record offers it. Without
 * one a record opens in Galley if it has one, else in the canvas if it has one, else the form. A
 * view the record does not offer (no blocks or rich text field, no preview address, a create screen
 * for the canvas) is never shown, whatever the URL says.
 */
export function useEditViewMode(offered: EditViewsOffered): [EditViewMode, (mode: EditViewMode) => void] {
  const [params, setParams] = useSearchParams()
  const named = params.get(VIEW_PARAM)
  const mode = pickMode(named, offered)
  const setMode = useCallback(
    (next: EditViewMode) => {
      setParams((prev) => new URLSearchParams([...prev.entries()].filter(([key]) => key !== VIEW_PARAM).concat([[VIEW_PARAM, next]])), { replace: true })
    },
    [setParams],
  )
  return [mode, setMode]
}

/** The view to show: the one named if offered, otherwise the first offered of Galley, canvas, form. */
function pickMode(named: string | null, offered: EditViewsOffered): EditViewMode {
  if (named === "form") return "form"
  if (named === "galley" && offered.galley) return "galley"
  if (named === "canvas" && offered.canvas) return "canvas"
  if (offered.galley) return "galley"
  return offered.canvas ? "canvas" : "form"
}
