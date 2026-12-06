import React from "react"
import { cn, useAutoParts } from "./parts.js"

/**
 * Why something was refused, in the server's words, announced as it appears. The one error message
 * of the inputs, the table and its buttons. `id` is what a control names in `aria-describedby`.
 */
export function FieldError({ id, as = "p", children, className }: { id?: string | undefined; as?: "p" | "div"; children: React.ReactNode; className?: string | undefined }): React.ReactElement {
  const { Text } = useAutoParts()
  return (
    <Text as={as} tone="error" className={cn("mt-1 text-xs", className)} role="alert" {...(id !== undefined && { id })}>
      {children}
    </Text>
  )
}
