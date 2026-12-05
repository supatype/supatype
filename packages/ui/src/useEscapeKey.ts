import React from "react"

/** Calls `onEscape` when Escape is pressed anywhere on the page, while `active`. */
export function useEscapeKey(onEscape: () => void, active = true): void {
  React.useEffect(() => {
    if (!active) return
    const onKey = (e: KeyboardEvent): void => { if (e.key === "Escape") onEscape() }
    document.addEventListener("keydown", onKey)
    return () => { document.removeEventListener("keydown", onKey) }
  }, [onEscape, active])
}
