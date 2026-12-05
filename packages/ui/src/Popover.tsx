import React from "react"
import { clsx } from "clsx"

/**
 * A panel that drops below the control it belongs to, over what follows: a picker's options. Its
 * parent is the anchor and needs `relative`; it spans the parent's width.
 */
export const Popover = React.forwardRef<HTMLDivElement, React.HTMLAttributes<HTMLDivElement>>(
  ({ className, ...props }, ref) => (
    <div
      ref={ref}
      className={clsx(
        "absolute left-0 right-0 top-full z-20 mt-1 rounded-lg border border-neutral-200 bg-white p-1.5 shadow-xl dark:border-neutral-800 dark:bg-neutral-900",
        className,
      )}
      {...props}
    />
  ),
)
Popover.displayName = "Popover"
