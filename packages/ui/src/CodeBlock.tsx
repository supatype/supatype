import React from "react"
import { clsx } from "clsx"

/** Monospace text that keeps its line breaks and scrolls sideways rather than wrapping. */
export function CodeBlock({ className, ...props }: React.HTMLAttributes<HTMLDivElement>): React.ReactElement {
  return (
    <div
      className={clsx(
        "overflow-x-auto whitespace-pre rounded-lg border border-neutral-200 bg-white p-4 font-mono text-sm text-neutral-900 dark:border-neutral-800 dark:bg-neutral-900 dark:text-neutral-100",
        className,
      )}
      {...props}
    />
  )
}
