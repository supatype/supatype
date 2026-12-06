import React from "react"
import { cn } from "./cn.js"
import { tk } from "./tokens.js"

export interface SwitchProps
  extends Omit<React.ButtonHTMLAttributes<HTMLButtonElement>, "onChange" | "type" | "role" | "aria-checked" | "aria-label"> {
  checked: boolean
  /** Called with the opposite value when the switch is clicked. */
  onChange: (checked: boolean) => void
  /** The switch's accessible name. */
  label: string
}

/** An on/off control that acts at once: a `role="switch"` button whose thumb slides across. */
export function Switch({ checked, onChange, label, className, ...props }: SwitchProps): React.ReactElement {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      onClick={() => { onChange(!checked) }}
      {...props}
      className={cn(
        "relative inline-flex h-5 w-9 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-50",
        tk.focusVisibleRingRing,
        checked ? tk.bgPrimary : tk.bgInput,
        className,
      )}
    >
      <span className={cn("pointer-events-none block h-4 w-4 rounded-full shadow-sm transition-transform", tk.bgPrimaryForeground, checked ? "translate-x-4" : "translate-x-0")} />
    </button>
  )
}
