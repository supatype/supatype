import React from "react"
import { cn } from "./cn.js"
import { tk } from "./tokens.js"

/**
 * A panel that drops below the control it belongs to, over what follows: a picker's options. Its
 * parent is the anchor and needs `relative`; it spans the parent's width.
 */
export const Popover = React.forwardRef<HTMLDivElement, React.HTMLAttributes<HTMLDivElement>>(
  ({ className, ...props }, ref) => (
    <div
      ref={ref}
      className={cn(
        "absolute left-0 right-0 top-full z-20 mt-1 rounded-lg border p-1.5 shadow-xl",
        tk.borderBorder,
        tk.bgPopover,
        className,
      )}
      {...props}
    />
  ),
)
Popover.displayName = "Popover"
