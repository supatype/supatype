import React from "react"
import { cn } from "./cn.js"
import { tk } from "./tokens.js"

export interface DropZoneProps extends React.HTMLAttributes<HTMLDivElement> {
  /** Lights the outline while a file is dragged over it. */
  active?: boolean
}

/** Where a file is dropped or chosen: a dashed outline round what it says and the buttons that choose. */
export function DropZone({ active = false, className, ...props }: DropZoneProps): React.ReactElement {
  return (
    <div
      className={cn(
        "flex flex-wrap items-center justify-center gap-2 rounded-lg border-2 border-dashed p-6 text-sm transition-colors",
        tk.textMutedForeground,
        active ? tk.borderRing : tk.borderInput,
        className,
      )}
      {...props}
    />
  )
}
