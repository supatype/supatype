import React from "react"
import { cn } from "./cn.js"
import { tk } from "./tokens.js"
import { Card } from "./Card.js"
import { useEscapeKey } from "./useEscapeKey.js"

export interface ModalProps extends Omit<React.HTMLAttributes<HTMLDivElement>, "role" | "aria-label" | "aria-modal"> {
  /** The dialog's accessible name. */
  label: string
  onClose: () => void
}

/**
 * A panel of its own over the page, for a task rather than a question: picking a file from a
 * bucket. Its children lay out their own header and body. It closes on Escape or a click outside it.
 */
export function Modal({ label, onClose, className, children, ...props }: ModalProps): React.ReactElement {
  useEscapeKey(onClose)
  return (
    <div
      className={cn("fixed inset-0 z-50 flex items-center justify-center px-4", tk.bgOverlay)}
      onClick={(e) => { if (e.target === e.currentTarget) onClose() }}
    >
      <Card
        padding="none"
        role="dialog"
        aria-modal="true"
        aria-label={label}
        className={cn("flex max-h-[min(560px,90vh)] w-full max-w-2xl flex-col overflow-hidden shadow-xl", className)}
        {...props}
      >
        {children}
      </Card>
    </div>
  )
}
