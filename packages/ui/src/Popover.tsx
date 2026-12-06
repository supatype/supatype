import React from "react"
import { cn } from "./cn.js"
import { tk } from "./tokens.js"

export interface PopoverProps extends React.HTMLAttributes<HTMLDivElement> {
  /**
   * Called when a press lands outside the anchor (the panel's parent) and when Escape is pressed.
   * Without it the panel adds no listeners and dismisses nothing.
   */
  onDismiss?: ((reason: "outside" | "escape") => void) | undefined
  /** After Escape dismisses the panel, and it has gone, focus goes to this element. */
  returnFocus?: React.RefObject<HTMLElement | null> | undefined
  /** Focused as the panel opens. */
  focusOnOpen?: React.RefObject<HTMLElement | null> | undefined
}

/** Dismissal while the panel is up: a press outside its anchor, or Escape. The handler is read when it fires. */
function useDismiss(panel: React.RefObject<HTMLDivElement | null>, { onDismiss, returnFocus }: Pick<PopoverProps, "onDismiss" | "returnFocus">): void {
  const latest = React.useRef(onDismiss)
  latest.current = onDismiss
  const escaped = React.useRef(false)
  const listening = onDismiss !== undefined
  React.useEffect(() => {
    if (!listening) return
    const onDown = (e: MouseEvent): void => {
      const anchor = panel.current?.parentElement
      if (anchor && e.target instanceof Node && !anchor.contains(e.target)) latest.current?.("outside")
    }
    const onKey = (e: KeyboardEvent): void => {
      if (e.key !== "Escape") return
      e.preventDefault()
      escaped.current = true
      latest.current?.("escape")
    }
    document.addEventListener("mousedown", onDown)
    document.addEventListener("keydown", onKey)
    return () => {
      document.removeEventListener("mousedown", onDown)
      document.removeEventListener("keydown", onKey)
      if (escaped.current) returnFocus?.current?.focus()
    }
  }, [listening, panel, returnFocus])
}

/**
 * A panel that drops below the control it belongs to, over what follows: a picker's options. Its
 * parent is the anchor and needs `relative`; it spans the parent's width. With `onDismiss` it also
 * closes itself on a press outside the anchor or Escape, and can take and return focus.
 */
export const Popover = React.forwardRef<HTMLDivElement, PopoverProps>(
  ({ className, onDismiss, returnFocus, focusOnOpen, ...props }, ref) => {
    const panel = React.useRef<HTMLDivElement | null>(null)
    useDismiss(panel, { onDismiss, returnFocus })
    React.useEffect(() => { focusOnOpen?.current?.focus() }, [focusOnOpen])
    const hold = (el: HTMLDivElement | null): void => {
      panel.current = el
      if (typeof ref === "function") ref(el)
      else if (ref) ref.current = el
    }
    return (
      <div
        ref={hold}
        className={cn(
          "absolute left-0 right-0 top-full z-20 mt-1 rounded-lg border p-1.5 shadow-xl",
          tk.borderBorder,
          tk.bgPopover,
          className,
        )}
        {...props}
      />
    )
  },
)
Popover.displayName = "Popover"
