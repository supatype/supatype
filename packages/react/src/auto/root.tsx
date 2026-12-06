import React from "react"
import { cn } from "./parts.js"

/**
 * The outermost element of an input or a table. `className` always lands here, so an app styles
 * the whole from outside it; `base` is its own layout.
 */
export function Root({ className, base, children }: { className: string | undefined; base?: string; children: React.ReactNode }): React.ReactElement {
  return <div className={cn(base, className)}>{children}</div>
}
