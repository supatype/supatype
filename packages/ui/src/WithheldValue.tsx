import React from "react"
import { cn } from "./cn.js"
import { tk } from "./tokens.js"

/**
 * What a field access rule did to a value. `hidden` is certain: the rule withholds this value.
 * `unknown` is the honest answer to a rule that reads the record: the record either withholds the
 * value or has none, and nothing the reader has can tell which.
 */
export type WithheldAccess = "hidden" | "unknown"

export interface WithheldValueProps extends React.HTMLAttributes<HTMLSpanElement> {
  access: WithheldAccess
}

const WORDS: Record<WithheldAccess, string> = {
  hidden: "Hidden by a field access rule",
  unknown: "Hidden by a field access rule, or empty",
}

const PADLOCK = "\u{1F512}"

/** A padlock in place of a value a field access rule kept from the reader. Shared by a table cell and a form. */
export function WithheldValue({ access, className, ...props }: WithheldValueProps): React.ReactElement {
  return (
    <span role="img" className={cn(tk.textMutedForeground, className)} title={WORDS[access]} aria-label={WORDS[access]} {...props}>
      {access === "unknown" ? `${PADLOCK}?` : PADLOCK}
    </span>
  )
}
