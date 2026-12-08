import React from "react"
import { cn } from "./cn.js"
import { FIELD_ERROR, FIELD_FRAME, FieldLayout, useField, type FieldExtras } from "./field.js"

export interface TextareaProps extends Omit<React.TextareaHTMLAttributes<HTMLTextAreaElement>, "prefix">, FieldExtras {
  label?: string
  error?: string
  /** "code" sets the text in a monospace face, for a payload or a query. Default "prose". */
  face?: "prose" | "code"
}

export const Textarea = React.forwardRef<HTMLTextAreaElement, TextareaProps>(
  ({ label, error, labelHidden, prefix, suffix, face = "prose", className, ...props }, ref) => {
    const field = useField(props, { label, error, labelHidden, prefix, suffix })
    return (
      <FieldLayout field={field}>
        <textarea
          ref={ref}
          {...props}
          {...field.control}
          className={cn("min-h-20 px-3 py-2", FIELD_FRAME, face === "code" && "font-mono", error && FIELD_ERROR, className)}
        />
      </FieldLayout>
    )
  },
)
Textarea.displayName = "Textarea"
