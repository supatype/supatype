import React from "react"
import { clsx } from "clsx"

export type ButtonVariant = "primary" | "secondary" | "ghost" | "danger"

/** "xs" is a compact label button, "icon" a square one whose whole face is a glyph. */
export type ButtonSize = "xs" | "icon" | "sm" | "md" | "lg"

/** How a button looks, by variant and size: shared by Button and the links that wear its face. */
export interface ButtonLook {
  variant?: ButtonVariant | undefined
  size?: ButtonSize | undefined
}

/** The classes of a button's face, for an element other than a <button> that is to look like one. */
export function buttonClass({ variant = "primary", size = "md" }: ButtonLook, className?: string | undefined): string {
  return clsx(
    "inline-flex items-center justify-center gap-1.5 rounded-lg font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-offset-2 disabled:pointer-events-none disabled:opacity-50",
    {
      "bg-purple-600 text-white hover:bg-purple-700": variant === "primary",
      "border border-neutral-300 bg-white text-neutral-900 hover:bg-neutral-50 dark:border-neutral-700 dark:bg-neutral-900 dark:text-neutral-100 dark:hover:bg-neutral-800": variant === "secondary",
      "text-neutral-600 hover:bg-neutral-100 dark:text-neutral-400 dark:hover:bg-neutral-800": variant === "ghost",
      "bg-red-600 text-white hover:bg-red-700": variant === "danger",
    },
    {
      "h-7 w-7 shrink-0": size === "icon",
      "px-2 py-1 text-[0.7rem]": size === "xs",
      "h-8 px-3 text-sm": size === "sm",
      "h-10 px-4 text-sm": size === "md",
      "h-12 px-6 text-base": size === "lg",
    },
    className,
  )
}

export interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement>, ButtonLook {}

export const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  ({ variant, size, className, children, ...props }, ref) => {
    return (
      <button ref={ref} className={buttonClass({ variant, size }, className)} {...props}>
        {children}
      </button>
    )
  },
)
Button.displayName = "Button"
