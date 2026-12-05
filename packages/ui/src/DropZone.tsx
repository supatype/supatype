import React from "react"
import { clsx } from "clsx"

export interface DropZoneProps extends React.HTMLAttributes<HTMLDivElement> {
  /** Lights the outline while a file is dragged over it. */
  active?: boolean
}

/** Where a file is dropped or chosen: a dashed outline round what it says and the buttons that choose. */
export function DropZone({ active = false, className, ...props }: DropZoneProps): React.ReactElement {
  return (
    <div
      className={clsx(
        "flex flex-wrap items-center justify-center gap-2 rounded-lg border-2 border-dashed p-6 text-sm text-neutral-600 transition-colors dark:text-neutral-400",
        active ? "border-purple-500" : "border-neutral-300 dark:border-neutral-700",
        className,
      )}
      {...props}
    />
  )
}
