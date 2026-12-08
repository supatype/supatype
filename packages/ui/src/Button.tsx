import React from "react"
import { cn } from "./cn.js"
import { DISABLED, FOCUS_RING } from "./states.js"
import { tk } from "./tokens.js"

export type ButtonVariant = "primary" | "secondary" | "ghost" | "danger"

/** "xs" is a compact label button, "icon" a square one whose whole face is a glyph. */
export type ButtonSize = "xs" | "icon" | "sm" | "md" | "lg"

/** How a button looks, by variant and size: shared by Button and the links that wear its face. */
export interface ButtonLook {
  variant?: ButtonVariant | undefined
  size?: ButtonSize | undefined
}

/** What a ghost button wears, and what ListButton shares: muted text that fills in on hover. */
export const GHOST_COLOURS = cn(tk.textMutedForeground, tk.hoverBgAccent)

const VARIANT_CLASSES: Record<ButtonVariant, string> = {
  primary: cn(tk.bgPrimary, tk.textPrimaryForeground, tk.hoverBgPrimaryHover),
  secondary: cn("border", tk.borderInput, tk.bgBackground, tk.textForeground, tk.hoverBgBackgroundHover),
  ghost: GHOST_COLOURS,
  danger: cn(tk.bgDestructive, tk.textDestructiveForeground, tk.hoverBgDestructiveHover),
}

const SIZE_CLASSES: Record<ButtonSize, string> = {
  icon: "h-7 w-7 shrink-0",
  xs: "px-2 py-1 text-[0.7rem]",
  sm: "h-8 px-3 text-sm",
  md: "h-10 px-4 text-sm",
  lg: "h-12 px-6 text-base",
}

const BASE = cn("inline-flex items-center justify-center gap-1.5 rounded-lg font-medium transition-colors", FOCUS_RING.plainOffset, DISABLED)

/** The classes of a button's face, for an element other than a <button> that is to look like one. */
export function buttonClass({ variant = "primary", size = "md" }: ButtonLook, className?: string | undefined): string {
  return cn(BASE, VARIANT_CLASSES[variant], SIZE_CLASSES[size], className)
}

export interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement>, ButtonLook {
  /** A glyph drawn before the text. A button given only text children, such as a swapped one, still receives it here. */
  icon?: React.ReactNode
}

export const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  ({ variant, size, className, icon, children, ...props }, ref) => (
    <button ref={ref} className={buttonClass({ variant, size }, className)} {...props}>
      {icon}
      {children}
    </button>
  ),
)
Button.displayName = "Button"
