import { createContext, useCallback, useContext, useMemo } from "react"
import { useLocation, useNavigate, type NavigateOptions } from "react-router-dom"

/** Studio's own pages that a host can show, by the last part of their address there. */
export type StudioPageId = "content" | "data" | "users" | "functions"

/**
 * Where Studio's own pages are when a host shows some of them inside a page of its own.
 *
 * A Studio page names other pages by their usual address: a list opens `/models/Post/3`. Inside a
 * host's page that address would leave the host. So links and moves go through here, which gives a
 * page the host shows its address there, and leaves every other address as it is.
 */
const SHOWN: ReadonlyArray<readonly [usual: string, within: StudioPageId]> = [
  ["/models", "content"],
  ["/data", "data"],
  ["/authentication/users", "users"],
  ["/edge-functions", "functions"],
]

/** `path` with `from` at its start changed to `to`, or undefined when it does not start with it. */
function moved(path: string, from: string, to: string): string | undefined {
  if (!path.startsWith(from)) return undefined
  const rest = path.slice(from.length)
  return rest === "" || "/?#".includes(rest.charAt(0)) ? `${to}${rest}` : undefined
}

/** The address of a Studio page inside the host's page at `base`, or the same address for a page not shown there. */
export function placeWithin(base: string, path: string): string {
  for (const [usual, within] of SHOWN) {
    const place = moved(path, usual, `${base}/${within}`)
    if (place !== undefined) return place
  }
  return path
}

/** The other way: the usual address of the Studio page at `path` inside `base`. */
function usualPath(base: string, path: string): string {
  for (const [usual, within] of SHOWN) {
    const own = moved(path, `${base}/${within}`, usual)
    if (own !== undefined) return own
  }
  return path
}

/** The address of the host's page that Studio's pages are shown inside, or null on their own. */
export const PlacesContext = createContext<string | null>(null)

/** Whether this page is shown inside a host's page, where the host has its own menu around it. */
export const useIsWithin = (): boolean => useContext(PlacesContext) !== null

/** The address to link to for a Studio page. */
export function usePlace(): (path: string) => string {
  const base = useContext(PlacesContext)
  return useCallback((path) => (base === null ? path : placeWithin(base, path)), [base])
}

/** Goes to a Studio page by its usual address. */
export function useStudioNavigate(): (path: string, options?: NavigateOptions) => void {
  const navigate = useNavigate()
  const place = usePlace()
  return useCallback((path, options) => { void navigate(place(path), options) }, [navigate, place])
}

/** The usual address of the Studio page on screen. */
export function useStudioPath(): string {
  const base = useContext(PlacesContext)
  const { pathname } = useLocation()
  return useMemo(() => (base === null ? pathname : usualPath(base, pathname)), [base, pathname])
}
