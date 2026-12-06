import React from "react"
import { cn } from "./style.js"
import { useInputParts } from "./parts.js"
import { IconRefresh } from "./icons.js"

/**
 * The small print the inputs share: how much of a length limit is used, a line explaining what a
 * value means, and why a value was refused. One look for each, rather than a class per input that
 * each restyled the same line.
 */

/** "12 / 80": how much of a field's length limit the value uses, under the field at its right. */
export function CharCount({ length, max, className }: { length: number; max: number; className?: string | undefined }): React.ReactElement {
  const { Text } = useInputParts()
  return <Text tone="muted" className={cn("mt-1 block text-right text-[0.7rem]", className)}>{length} / {max}</Text>
}

/** A line under a field saying what its value means. */
export function FieldHint({ children, className }: { children: React.ReactNode; className?: string | undefined }): React.ReactElement {
  const { Text } = useInputParts()
  return <Text as="p" tone="muted" className={cn("mt-1 text-xs", className)}>{children}</Text>
}

/** Why a field's value was refused, under it, announced as it appears. `id` is what the control names. */
export function FieldError({ id, as = "p", children, className }: { id?: string | undefined; as?: "p" | "div"; children: React.ReactNode; className?: string | undefined }): React.ReactElement {
  const { Text } = useInputParts()
  return (
    <Text as={as} tone="error" className={cn("mt-1 text-xs", className)} role="alert" {...(id !== undefined && { id })}>
      {children}
    </Text>
  )
}

/** The button beside a derived field that refills it from its sources, named for what it reads. */
export function RefillButton({ label, onRefill, className }: { label: string; onRefill: () => void; className?: string | undefined }): React.ReactElement {
  const { IconButton } = useInputParts()
  return (
    <IconButton label={label} onClick={onRefill} {...(className !== undefined && { className })}>
      <IconRefresh size={18} />
    </IconButton>
  )
}

/**
 * The root of an input that is a single part: the part when the app gave no `className`, else a
 * `div` that carries it. A part puts its own `className` on the control, so the root has to be
 * an element of the input's own.
 */
export function Rooted({ className, children }: { className: string | undefined; children: React.ReactElement }): React.ReactElement {
  return className === undefined ? children : <div className={className}>{children}</div>
}
