import React from "react"
import { cn } from "./cn.js"
import { FIELD_ERROR, FIELD_FRAME, FieldLayout, useField, type FieldExtras } from "./field.js"

/** A native `<select>`: pass `<option>` (and `<optgroup>`) elements as children. */
export interface SelectProps extends Omit<React.SelectHTMLAttributes<HTMLSelectElement>, "prefix">, FieldExtras {
  label?: string
  error?: string
}

export const Select = React.forwardRef<HTMLSelectElement, SelectProps>(
  ({ label, error, labelHidden, prefix, suffix, className, children, ...props }, ref) => {
    const field = useField(props, { label, error, labelHidden, prefix, suffix })
    return (
      <FieldLayout field={field}>
        <select
          ref={ref}
          {...props}
          {...field.control}
          className={cn("h-10 px-3", FIELD_FRAME, error && FIELD_ERROR, className)}
        >
          {children}
        </select>
      </FieldLayout>
    )
  },
)
Select.displayName = "Select"
