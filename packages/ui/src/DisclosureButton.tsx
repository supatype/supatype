import React from "react"
import { cn } from "./cn.js"
import { FOCUS_RING, ROW } from "./states.js"
import { tk } from "./tokens.js"

export interface DisclosureButtonProps extends Omit<React.ButtonHTMLAttributes<HTMLButtonElement>, "aria-expanded"> {
  /** Whether the thing it heads is open. `undefined` means there is nothing to disclose: it is disabled. */
  open: boolean | undefined
}

/**
 * The header of something that opens and closes in place: full width, left-aligned, carrying
 * `aria-expanded`. Padding is the caller's, to match the card or row it heads.
 */
export function DisclosureButton({ open, disabled = false, className, ...props }: DisclosureButtonProps): React.ReactElement {
  return (
    <button
      type="button"
      aria-expanded={open}
      disabled={open === undefined || disabled}
      className={cn(
        ROW,
        FOCUS_RING.inset,
        "disabled:cursor-default",
        tk.enabledHoverBgAccent,
        className,
      )}
      {...props}
    />
  )
}
