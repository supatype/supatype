import React from "react"
import { cn } from "./cn.js"
import { tk } from "./tokens.js"
import { FieldError, FieldLabel, useField } from "./field.js"

/** A native checkbox, so `checked`, `defaultChecked` and `onChange` work as they do on `<input>`. */
export interface CheckboxProps extends Omit<React.InputHTMLAttributes<HTMLInputElement>, "type"> {
  label?: string
  error?: string
}

export const Checkbox = React.forwardRef<HTMLInputElement, CheckboxProps>(
  ({ label, error, className, ...props }, ref) => {
    const field = useField(props, { label, error })
    return (
      <div className="flex flex-col gap-1.5">
        <div className="flex items-center gap-2">
          <input
            ref={ref}
            type="checkbox"
            {...props}
            {...field.control}
            className={cn(
              "h-4 w-4 shrink-0 rounded disabled:opacity-50",
              tk.accentPrimary,
              "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-offset-2",
              tk.focusVisibleRingRing,
              error && cn("outline outline-1 outline-offset-1", tk.outlineDestructiveText),
              className,
            )}
          />
          <FieldLabel field={field} />
        </div>
        <FieldError field={field} />
      </div>
    )
  },
)
Checkbox.displayName = "Checkbox"
