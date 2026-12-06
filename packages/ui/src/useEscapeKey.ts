import React from "react"

/**
 * Calls `onEscape` when Escape is pressed anywhere on the page, while `active`. The handler is kept
 * in a ref, so a new function on every render does not take the listener off the page and put it back.
 */
export function useEscapeKey(onEscape: () => void, active = true): void {
  const latest = React.useRef(onEscape)
  latest.current = onEscape
  React.useEffect(() => {
    if (!active) return
    const onKey = (e: KeyboardEvent): void => { if (e.key === "Escape") latest.current() }
    document.addEventListener("keydown", onKey)
    return () => { document.removeEventListener("keydown", onKey) }
  }, [active])
}
