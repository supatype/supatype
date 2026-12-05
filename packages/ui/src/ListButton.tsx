import React from "react"
import { clsx } from "clsx"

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
      className={clsx(
        "flex w-full min-w-0 items-center gap-2 rounded-lg px-3 py-2 text-left text-sm text-neutral-600 transition-colors hover:bg-neutral-100 hover:text-neutral-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-purple-500 disabled:cursor-not-allowed disabled:opacity-40 dark:text-neutral-400 dark:hover:bg-neutral-800 dark:hover:text-neutral-100",
        selected && "bg-neutral-100 font-medium text-neutral-900 dark:bg-neutral-800 dark:text-neutral-100",
        className,
      )}
      {...props}
    />
  )
}
