// The parts a data table draws around its rows: the bar above it, a message in place of rows, a
// refusal, and the pager under it. Colours come from the tokens, like every other part.
import React from "react"
import { Button } from "./Button.js"
import { cn } from "./cn.js"
import { tk } from "./tokens.js"

export type ToolbarProps = React.HTMLAttributes<HTMLDivElement>

/** A wrapping row for the controls above a table: search, filters and actions. */
export function Toolbar({ className, ...props }: ToolbarProps): React.ReactElement {
  return <div className={cn("flex flex-wrap items-center gap-2", className)} {...props} />
}

export type EmptyStateProps = React.HTMLAttributes<HTMLDivElement>

/** What a table says in place of rows: nothing found, or still loading. A status region, so it is announced. */
export function EmptyState({ className, ...props }: EmptyStateProps): React.ReactElement {
  return <div role="status" className={cn("py-8 text-center text-sm", tk.textMutedForeground, className)} {...props} />
}

export type CellTone = "default" | "muted" | "accent"

const CELL_TONES: Record<CellTone, string> = {
  default: "",
  muted: tk.textMutedForeground,
  accent: tk.textPrimaryText,
}

export interface CellValueProps extends React.HTMLAttributes<HTMLSpanElement> {
  /** "muted" for a missing value or a date, "accent" for a marker such as a stored file. Default "default". */
  tone?: CellTone
}

/** The words in a table cell, in the tone that says what they are. */
export function CellValue({ tone = "default", className, ...props }: CellValueProps): React.ReactElement {
  return <span className={cn(CELL_TONES[tone], className)} {...props} />
}

export type AlertProps = React.HTMLAttributes<HTMLDivElement>

/** Why something was refused, announced as it appears. */
export function Alert({ className, ...props }: AlertProps): React.ReactElement {
  return <div role="alert" className={cn("text-sm", tk.textDestructiveText, className)} {...props} />
}

/** One of the pager's two buttons: its words, whether it can be used, and what it does. */
export interface PagerStep {
  label: string
  disabled: boolean
  onClick(): void
}

export interface PagerProps {
  /** Where the reader is, in words, such as "11 to 20 of 45". */
  label: string
  previous: PagerStep
  next: PagerStep
  className?: string | undefined
}

/** The row under a table: where the reader is, and the way to the page before and the page after. */
export function Pager({ label, previous, next, className }: PagerProps): React.ReactElement {
  return (
    <nav aria-label="Pages" className={cn("flex items-center justify-between gap-2 text-sm", tk.textMutedForeground, className)}>
      <span>{label}</span>
      <span className="flex items-center gap-2">
        {[previous, next].map((step) => (
          <Button key={step.label} type="button" variant="secondary" size="sm" disabled={step.disabled} onClick={step.onClick}>
            {step.label}
          </Button>
        ))}
      </span>
    </nav>
  )
}
