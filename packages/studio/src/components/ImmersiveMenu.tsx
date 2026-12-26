import React, { useEffect } from "react"
import { useImmersiveMenu, useIsImmersive } from "../hooks/useImmersive.js"
import { SecondaryPanel } from "./SecondaryPanel.js"
import { Sidebar } from "./Sidebar.js"

/**
 * The Studio main menu slid in over a full screen view, the same menu the shell shows beside every
 * other page, with the section's own list beside it: on a record, the models to switch to. A click
 * outside them, Escape, or picking an entry of the list closes both.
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
      {/* One row, so the list sits beside the menu at whatever width the menu has. */}
      <div className="fixed left-0 top-0 z-50 flex h-screen">
        <Sidebar {...sidebar} drawer />
        <SecondaryPanel drawer onClose={() => { setOpen(false) }} />
      </div>
    </>
  )
}
