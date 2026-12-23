import React, { createContext, useContext, useEffect, useMemo, useState } from "react"

interface ImmersiveState {
  immersive: boolean
  setImmersive: (on: boolean) => void
}

/** Outside a Studio shell nothing hides, and asking to is harmless. */
const ImmersiveContext = createContext<ImmersiveState>({ immersive: false, setImmersive: () => {} })

/**
 * Holds whether the page on screen has asked for the whole window. The shell reads it with
 * {@link useIsImmersive} to drop its menus and page chrome; a view asks with {@link useImmersive}.
 */
export function ImmersiveProvider({ children }: { children: React.ReactNode }): React.ReactElement {
  const [immersive, setImmersive] = useState(false)
  const value = useMemo(() => ({ immersive, setImmersive }), [immersive])
  return <ImmersiveContext.Provider value={value}>{children}</ImmersiveContext.Provider>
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
  const { setImmersive } = useContext(ImmersiveContext)
  useEffect(() => {
    if (!active) return undefined
    setImmersive(true)
    return () => { setImmersive(false) }
  }, [active, setImmersive])
}
