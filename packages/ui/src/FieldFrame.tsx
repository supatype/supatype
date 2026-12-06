import React from "react"
import { cn } from "./cn.js"
import { tk } from "./tokens.js"
import { FIELD_COLORS } from "./field.js"

export interface FieldFrameProps extends React.HTMLAttributes<HTMLDivElement> {
  /** Lights the border and ring as if a part of it had focus, for a frame that is open. */
  active?: boolean
}

/**
 * A control made of several parts that reads as one field: a search box with its own buttons
 * beside it. It wears a form control's border and fill, and its focus ring lights while any
 * part of it has focus.
 */
export const FieldFrame = React.forwardRef<HTMLDivElement, FieldFrameProps>(
  ({ active = false, className, ...props }, ref) => (
    <div
      ref={ref}
      className={cn(
        "flex w-full min-w-0 items-center gap-2 rounded-lg border px-3 py-1 text-sm transition-colors",
        FIELD_COLORS,
        "focus-within:ring-1",
        tk.focusWithinBorderRing,
        tk.focusWithinRingRing,
        active && cn("ring-2", tk.borderRing, tk.ringRing20),
        className,
      )}
      {...props}
    />
  ),
)
FieldFrame.displayName = "FieldFrame"
