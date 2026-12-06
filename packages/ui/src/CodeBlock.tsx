import React from "react"
import { cn } from "./cn.js"
import { tk } from "./tokens.js"

/** Monospace text that keeps its line breaks and scrolls sideways rather than wrapping. */
export function CodeBlock({ className, ...props }: React.HTMLAttributes<HTMLDivElement>): React.ReactElement {
  return (
    <div
      className={cn(
        "overflow-x-auto whitespace-pre rounded-lg border p-4 font-mono text-sm",
        tk.borderBorder,
        tk.bgCard,
        tk.textForeground,
        className,
      )}
      {...props}
    />
  )
}
