import React from "react"
import { cn } from "./cn.js"
import { FIELD_ERROR, FIELD_FRAME, FieldLayout, useField, type FieldExtras } from "./field.js"

export interface InputProps extends Omit<React.InputHTMLAttributes<HTMLInputElement>, "prefix">, FieldExtras {
  label?: string
  error?: string
}

export const Input = React.forwardRef<HTMLInputElement, InputProps>(
  ({ label, error, labelHidden, prefix, suffix, className, ...props }, ref) => {
    const field = useField(props, { label, error, labelHidden, prefix, suffix })
    return (
      <FieldLayout field={field}>
        <input
          ref={ref}
          {...props}
          {...field.control}
          className={cn("h-10 px-3", FIELD_FRAME, error && FIELD_ERROR, className)}
        />
      </FieldLayout>
    )
  },
)
Input.displayName = "Input"
