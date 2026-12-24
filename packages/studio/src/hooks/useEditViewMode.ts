import { useCallback } from "react"
import { useSearchParams } from "react-router-dom"

/** How a record is edited: as a full-screen document (Galley) or as the form. */
export type EditViewMode = "galley" | "form"

/** What Galley shows: the site's own page, edited in place, or the record's blocks as a document. */
export type GalleyPane = "page" | "blocks"

const VIEW_PARAM = "view"
const PANE_PARAM = "pane"

/** One choice kept in the URL the way `?locale=` is, so a link opens the same view. */
function useUrlChoice(param: string): [string | null, (next: string) => void] {
  const [params, setParams] = useSearchParams()
  const set = useCallback(
    (next: string) => {
      setParams((prev) => new URLSearchParams([...prev.entries()].filter(([key]) => key !== param).concat([[param, next]])), { replace: true })
    },
    [param, setParams],
  )
  return [params.get(param), set]
}

/**
 * The view a record opens in, kept as `?view=galley|form`. A record opens in Galley if it has one,
 * else the form. A view the record does not offer is never shown, whatever the URL says, and a name
 * Studio no longer has (an old `?view=canvas` link) opens what the record opens in by default.
 */
export function useEditViewMode(galleyOffered: boolean): [EditViewMode, (mode: EditViewMode) => void] {
  const [named, setMode] = useUrlChoice(VIEW_PARAM)
  return [named !== "form" && galleyOffered ? "galley" : "form", setMode]
}

/** Galley's pane, kept as `?pane=page|blocks`. The real page comes first; the caller shows blocks when there is none. */
export function useGalleyPane(): [GalleyPane, (pane: GalleyPane) => void] {
  const [named, setPane] = useUrlChoice(PANE_PARAM)
  return [named === "blocks" ? "blocks" : "page", setPane]
}
