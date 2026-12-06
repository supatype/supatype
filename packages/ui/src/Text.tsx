import React from "react"
import { cn } from "./cn.js"
import { tk } from "./tokens.js"

export type TextTone = "default" | "muted" | "error" | "accent"

const TONES: Record<TextTone, string> = {
  default: tk.textForeground,
  muted: tk.textMutedForeground,
  error: tk.textDestructiveText,
  accent: tk.textPrimaryText,
}

export interface TextProps extends React.HTMLAttributes<HTMLElement> {
  /** The element drawn. Default "span". */
  as?: "span" | "p" | "div"
  /** What the words mean, which sets their colour: "muted" for small print, "error" for a refusal. Default "default". */
  tone?: TextTone
}

/** Words in a colour that says what they are. Size, spacing and weight are the caller's classes. */
export function Text({ as: Tag = "span", tone = "default", className, ...props }: TextProps): React.ReactElement {
  return <Tag className={cn(TONES[tone], className)} {...props} />
}
