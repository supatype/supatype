"use client"

import React from "react"
import { useFormParts } from "./form-parts.js"
import { useFormView } from "./form-context.js"

export interface AutoSubmitProps {
  /** The button's words. Defaults to the form's `submitLabel`. */
  children?: React.ReactNode
  /** The button's class. Replaces the form's `classNames.submit`. */
  className?: string | undefined
}

/** The button that saves the record. Draw it inside an `AutoForm`. It waits while a save is under way. */
export function AutoSubmit({ children, className }: AutoSubmitProps): React.ReactElement {
  const { Button } = useFormParts()
  const { form, classNames, submitLabel } = useFormView("AutoSubmit")
  return (
    <Button type="submit" disabled={form.saving} className={className ?? classNames.submit}>
      {children ?? submitLabel}
    </Button>
  )
}
