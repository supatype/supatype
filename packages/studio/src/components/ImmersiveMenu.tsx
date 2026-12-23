import React, { useEffect } from "react"
import { useImmersiveMenu, useIsImmersive } from "../hooks/useImmersive.js"
import { Sidebar } from "./Sidebar.js"

/**
 * The Studio main menu slid in over a full screen view, the same menu the shell shows beside every
 * other page. A click outside it, or Escape, closes it.
 */
export function ImmersiveMenu({ sidebar }: { sidebar: React.ComponentProps<typeof Sidebar> }): React.ReactElement | null {
  const immersive = useIsImmersive()
  const { open, setOpen } = useImmersiveMenu()
  const shown = immersive && open
  useEffect(() => {
    if (!shown) return undefined
    const onKey = (event: KeyboardEvent): void => { if (event.key === "Escape") setOpen(false) }
    document.addEventListener("keydown", onKey)
    return () => { document.removeEventListener("keydown", onKey) }
  }, [shown, setOpen])
  if (!shown) return null
  return (
    <>
      <div data-immersive-scrim className="fixed inset-0 z-40 bg-black/40" onClick={() => { setOpen(false) }} aria-hidden="true" />
      <Sidebar {...sidebar} drawer className="fixed left-0 top-0 z-50 h-screen" />
    </>
  )
}
