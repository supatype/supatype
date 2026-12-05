import React from "react"
import { Button, type ButtonProps } from "./Button.js"

export interface IconButtonProps extends Omit<ButtonProps, "aria-label" | "title"> {
  /** The button's accessible name and its tooltip: a glyph alone names nothing to a screen reader. */
  label: string
}

/** A button whose whole face is a glyph, passed as children. Ghost and square by default. */
export const IconButton = React.forwardRef<HTMLButtonElement, IconButtonProps>(
  ({ label, variant = "ghost", size = "icon", ...props }, ref) => (
    <Button ref={ref} type="button" variant={variant} size={size} aria-label={label} title={label} {...props} />
  ),
)
IconButton.displayName = "IconButton"
