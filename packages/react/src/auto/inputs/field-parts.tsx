import React from "react"
import { cn } from "../style.js"
import { useAutoParts } from "../parts.js"
import { Root } from "../root.js"
import { IconRefresh } from "./icons.js"

/**
 * The small print the inputs share: how much of a length limit is used, a line explaining what a
 * value means, and why a value was refused. One look for each, rather than a class per input that
 * each restyled the same line.
 */

/** "12 / 80": how much of a field's length limit the value uses, under the field at its right. */
export function CharCount({ length, max, className }: { length: number; max: number; className?: string | undefined }): React.ReactElement {
  const { Text } = useAutoParts()
  return <Text tone="muted" className={cn("mt-1 block text-right text-[0.7rem]", className)}>{length} / {max}</Text>
}

/** A line under a field saying what its value means. */
export function FieldHint({ children, className }: { children: React.ReactNode; className?: string | undefined }): React.ReactElement {
  const { Text } = useAutoParts()
  return <Text as="p" tone="muted" className={cn("mt-1 text-xs", className)}>{children}</Text>
}

/** Why a field's value was refused, under it, announced as it appears. `id` is what the control names. */
export function FieldError({ id, as = "p", children, className }: { id?: string | undefined; as?: "p" | "div"; children: React.ReactNode; className?: string | undefined }): React.ReactElement {
  const { Text } = useAutoParts()
  return (
    <Text as={as} tone="error" className={cn("mt-1 text-xs", className)} role="alert" {...(id !== undefined && { id })}>
      {children}
    </Text>
  )
}

/** The button beside a derived field that refills it from its sources, named for what it reads. */
export function RefillButton({ label, onRefill, className }: { label: string; onRefill: () => void; className?: string | undefined }): React.ReactElement {
  const { IconButton } = useAutoParts()
  return (
    <IconButton label={label} onClick={onRefill} {...(className !== undefined && { className })}>
      <IconRefresh size={18} />
    </IconButton>
  )
}

/** What a derived field shows beside its box: the text so far, its length limit, and how to refill it. */
export interface DerivedRowProps {
  className: string | undefined
  classNames: { button?: string | undefined; hint?: string | undefined } | undefined
  readOnly: boolean
  text: string
  max: number | undefined
  refill: { label: string; onRefill: () => void }
  children: React.ReactNode
}

/** The row a slug or derived text field is: its box, the refill button beside it, and the length count under it. */
export function DerivedRow({ className, classNames, readOnly, text, max, refill, children }: DerivedRowProps): React.ReactElement {
  return (
    <Root className={className}>
      <div className="flex w-full items-center gap-2">
        <div className="min-w-0 flex-1">{children}</div>
        {!readOnly && <RefillButton label={refill.label} onRefill={refill.onRefill} className={classNames?.button} />}
      </div>
      {max !== undefined && max > 0 && <CharCount length={text.length} max={max} className={classNames?.hint} />}
    </Root>
  )
}
