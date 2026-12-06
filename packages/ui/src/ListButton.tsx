import React from "react"
import { cn } from "./cn.js"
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
        "flex w-full min-w-0 items-center gap-2 rounded-lg px-3 py-2 text-left text-sm transition-colors focus-visible:outline-none focus-visible:ring-2 disabled:cursor-not-allowed disabled:opacity-40",
        tk.textMutedForeground,
        tk.hoverBgAccent,
        tk.hoverTextForeground,
        tk.focusVisibleRingRing,
        selected && cn("font-medium", tk.bgAccent, tk.textForeground),
        className,
      )}
      {...props}
    />
  )
}
