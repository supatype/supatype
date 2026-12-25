import { useCallback } from "react"
import { useSearchParams } from "react-router-dom"

/**
 * What the record editor shows: Galley on the site's own page, Galley's block document, or the form.
 * One switch offers all three.
 */
export type EditSurface = "page" | "blocks" | "form"

/** The surfaces a record has: Galley at all, and within it the site's own page. */
export interface SurfacesOffered {
  galley: boolean
  page: boolean
}

const VIEW_PARAM = "view"
const PANE_PARAM = "pane"

const SURFACES: ReadonlyArray<{ id: EditSurface; label: string }> = [
  { id: "page", label: "Page" },
  { id: "blocks", label: "Blocks" },
  { id: "form", label: "Form" },
]

/** The switch's choices: all three, or without Page where the record has no page to show. */
export function surfaceChoices(offered: SurfacesOffered): ReadonlyArray<{ id: EditSurface; label: string }> {
  return SURFACES.filter(({ id }) => id !== "page" || offered.page)
}

/** The address's parameters for a surface. The form leaves the pane as it was. */
function paramsFor(surface: EditSurface): Array<[string, string]> {
  if (surface === "form") return [[VIEW_PARAM, "form"]]
  return [[VIEW_PARAM, "galley"], [PANE_PARAM, surface]]
}

/**
 * The surface a record opens in, kept in the URL the way `?locale=` is, as `?view=galley|form` and
 * `?pane=page|blocks`. A record opens in Galley if it has one, on the site's page if it has that.
 * A surface the record does not offer is never shown, whatever the URL says, and a name Studio no
 * longer has (an old `?view=canvas` link) opens what the record opens in by default.
 */
export function useEditSurface(offered: SurfacesOffered): [EditSurface, (surface: EditSurface) => void] {
  const [params, setParams] = useSearchParams()
  // One write for both parameters: a second write in the same click would drop the first.
  const set = useCallback(
    (surface: EditSurface) => {
      setParams((prev) => {
        const next = new URLSearchParams(prev)
        for (const [key, value] of paramsFor(surface)) next.set(key, value)
        return next
      }, { replace: true })
    },
    [setParams],
  )
  if (!offered.galley || params.get(VIEW_PARAM) === "form") return ["form", set]
  return [offered.page && params.get(PANE_PARAM) !== "blocks" ? "page" : "blocks", set]
}
