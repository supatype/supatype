import React from "react"
import { cn } from "./cn.js"
import { GHOST_COLOURS } from "./Button.js"
import { DISABLED, FOCUS_RING, ROW } from "./states.js"
import { tk } from "./tokens.js"

export interface ListButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  /** Marks it `aria-current` and fills it. Pass `role="option"` and `aria-selected` in a listbox. */
  selected?: boolean
}

/** One choice in a vertical list of choices: full width, left-aligned, highlighted on hover. */
export function ListButton({ selected = false, className, ...props }: ListButtonProps): React.ReactElement {
  return (
    <button
      type="button"
      aria-current={selected ? "true" : undefined}
      className={cn(
        ROW,
        "rounded-lg px-3 py-2 text-sm",
        FOCUS_RING.base,
        DISABLED,
        GHOST_COLOURS,
        tk.hoverTextForeground,
        selected && cn("font-medium", tk.bgAccent, tk.textForeground),
        className,
      )}
      {...props}
    />
  )
}
