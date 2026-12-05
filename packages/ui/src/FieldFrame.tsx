import React from "react"
import { clsx } from "clsx"
import { FIELD_COLORS } from "./field.js"

/**
 * A control made of several parts that reads as one field: a search box with its own buttons
 * beside it. It wears a form control's border and fill, and its focus ring lights while any
 * part of it has focus.
 */
export const FieldFrame = React.forwardRef<HTMLDivElement, React.HTMLAttributes<HTMLDivElement>>(
  ({ className, ...props }, ref) => (
    <div
      ref={ref}
      className={clsx(
        "flex w-full min-w-0 items-center gap-2 rounded-lg border px-3 py-1 text-sm transition-colors",
        FIELD_COLORS,
        "focus-within:border-purple-500 focus-within:ring-1 focus-within:ring-purple-500",
        className,
      )}
      {...props}
    />
  ),
)
FieldFrame.displayName = "FieldFrame"
