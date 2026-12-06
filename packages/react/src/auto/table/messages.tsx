"use client"

import React from "react"
import { cn, useAutoParts } from "../parts.js"

/** What a table says in place of rows: still loading, or nothing found. A status region, so it is announced. */
export function StatusMessage({ className, children }: { className?: string | undefined; children: React.ReactNode }): React.ReactElement {
  const { Text } = useAutoParts()
  return <Text as="div" tone="muted" role="status" className={cn("py-8 text-center text-sm", className)}>{children}</Text>
}
