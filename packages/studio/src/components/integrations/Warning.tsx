import React from "react"
import { Card } from "../ui.js"

/** Something about a connection that the person should know or act on. */
export function Warning({ children }: { children: React.ReactNode }): React.ReactElement {
  return (
    <Card role="status" className="border-amber-500/30 bg-amber-500/5 px-4 py-3 space-y-2 text-xs text-foreground">
      {children}
    </Card>
  )
}
