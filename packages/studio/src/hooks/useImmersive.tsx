import React, { createContext, useContext, useEffect, useMemo, useState } from "react"

interface ImmersiveState {
  immersive: boolean
  setImmersive: (on: boolean) => void
  /** Whether the Studio menu is slid in over the full screen view. */
  menuOpen: boolean
  setMenuOpen: (open: boolean) => void
}

/** Outside a Studio shell nothing hides, and asking to is harmless. */
const ImmersiveContext = createContext<ImmersiveState>({ immersive: false, setImmersive: () => {}, menuOpen: false, setMenuOpen: () => {} })

/**
 * Holds whether the page on screen has asked for the whole window. The shell reads it with
 * {@link useIsImmersive} to drop its menus and page chrome; a view asks with {@link useImmersive}.
 */
export function ImmersiveProvider({ children }: { children: React.ReactNode }): React.ReactElement {
  const [immersive, setImmersive] = useState(false)
  const [menuOpen, setMenuOpen] = useState(false)
  const value = useMemo(() => ({ immersive, setImmersive, menuOpen, setMenuOpen }), [immersive, menuOpen])
  return <ImmersiveContext.Provider value={value}>{children}</ImmersiveContext.Provider>
}

/** Whether the Studio menu is open over a full screen view, and how to open or close it. */
export function useImmersiveMenu(): { open: boolean; setOpen: (open: boolean) => void } {
  const { menuOpen, setMenuOpen } = useContext(ImmersiveContext)
  return { open: menuOpen, setOpen: setMenuOpen }
}

/** Whether a view is showing full screen, so the shell should hide its own chrome. */
export function useIsImmersive(): boolean {
  return useContext(ImmersiveContext).immersive
}

/**
 * Asks the shell to hide its chrome while `active` holds and the calling view is mounted. The ask is
 * withdrawn on unmount, so a view that was never asked for it, and every view after this one,
 * keeps the usual chrome.
 */
export function useImmersive(active: boolean): void {
  const { setImmersive, setMenuOpen } = useContext(ImmersiveContext)
  useEffect(() => {
    if (!active) return undefined
    setImmersive(true)
    return () => { setImmersive(false); setMenuOpen(false) }
  }, [active, setImmersive, setMenuOpen])
}
