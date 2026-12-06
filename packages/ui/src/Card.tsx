import React from "react"
import { cn } from "./cn.js"
import { tk } from "./tokens.js"

export interface CardProps extends React.HTMLAttributes<HTMLDivElement> {
  /** "none" for content that lays out its own padding. Default "md". */
  padding?: "none" | "sm" | "md" | "lg"
}

export const Card = React.forwardRef<HTMLDivElement, CardProps>(
  ({ padding = "md", className, children, ...props }, ref) => {
    return (
      <div
        ref={ref}
        className={cn(
          "rounded-xl border",
          tk.borderBorder,
          tk.bgCard,
          {
            "p-4": padding === "sm",
            "p-6": padding === "md",
            "p-8": padding === "lg",
          },
          className,
        )}
        {...props}
      >
        {children}
      </div>
    )
  },
)
Card.displayName = "Card"
