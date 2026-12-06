import React from "react"
import { cn } from "./cn.js"
import { tk } from "./tokens.js"

export interface LabelProps extends React.LabelHTMLAttributes<HTMLLabelElement> {
  /** "muted" for a label that sits quietly above a compact field. Default "default". */
  tone?: "default" | "muted"
}

/** The name of a field, tied to its control by `htmlFor`. */
export function Label({ tone = "default", className, ...props }: LabelProps): React.ReactElement {
  return <label className={cn(tone === "muted" ? tk.textMutedForeground : tk.textForeground, className)} {...props} />
}
