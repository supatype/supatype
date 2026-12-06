import React from "react"
import { cn } from "./cn.js"
import { Card, type CardProps } from "./Card.js"
import { tk } from "./tokens.js"

/** Monospace text that keeps its line breaks and scrolls sideways rather than wrapping. */
export function CodeBlock({ className, ...props }: Omit<CardProps, "padding">): React.ReactElement {
  return <Card padding="none" className={cn("overflow-x-auto whitespace-pre rounded-lg p-4 font-mono text-sm", tk.textForeground, className)} {...props} />
}
