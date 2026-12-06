"use client"

import React from "react"
import { cn } from "../style.js"
import { useAutoParts } from "../parts.js"

interface MessageProps {
  className?: string | undefined
  children: React.ReactNode
}

/** Why something was refused, in the server's words, announced as it appears. */
export function ErrorMessage({ className, children }: MessageProps): React.ReactElement {
  const { Text } = useAutoParts()
  return <Text as="div" tone="error" role="alert" className={cn("text-sm", className)}>{children}</Text>
}

/** What a table says in place of rows: still loading, or nothing found. A status region, so it is announced. */
export function StatusMessage({ className, children }: MessageProps): React.ReactElement {
  const { Text } = useAutoParts()
  return <Text as="div" tone="muted" role="status" className={cn("py-8 text-center text-sm", className)}>{children}</Text>
}
