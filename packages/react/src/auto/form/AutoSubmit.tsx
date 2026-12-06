"use client"

import React from "react"
import { useFormParts } from "./form-parts.js"
import { useFormControl, useFormState } from "./form-context.js"
import { joinClass } from "./merge-class-names.js"

export interface AutoSubmitProps {
  /** The button's words. Defaults to the form's `submitLabel`. */
  children?: React.ReactNode
  /** Added to the form's `classNames.submit`. */
  className?: string | undefined
}

/** The button that saves the record. Draw it inside an `AutoForm`. It waits while a save is under way. */
export function AutoSubmit({ children, className }: AutoSubmitProps): React.ReactElement {
  const { Button } = useFormParts()
  const { classNames, submitLabel } = useFormControl("AutoSubmit")
  const { saving } = useFormState("AutoSubmit")
  return (
    <Button type="submit" disabled={saving} className={joinClass(classNames.submit, className)}>
      {children ?? submitLabel}
    </Button>
  )
}
