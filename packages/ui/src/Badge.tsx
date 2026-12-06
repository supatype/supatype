import React from "react"
import { cn } from "./cn.js"
import { tk } from "./tokens.js"

export type BadgeVariant = "default" | "success" | "warning" | "danger" | "purple" | "info" | "outline"

export interface BadgeProps extends React.HTMLAttributes<HTMLSpanElement> {
  variant?: BadgeVariant
}

const VARIANT_CLASSES: Record<BadgeVariant, string> = {
  default: cn(tk.bgSecondary, tk.textSecondaryForeground),
  success: cn(tk.bgSuccess, tk.textSuccessForeground),
  warning: cn(tk.bgWarning, tk.textWarningForeground),
  danger: cn(tk.bgDanger, tk.textDangerForeground),
  purple: cn(tk.bgPurple, tk.textPurpleForeground),
  info: cn(tk.bgInfo, tk.textInfoForeground),
  outline: cn("border bg-transparent", tk.borderInput, tk.textSecondaryForeground),
}

export const Badge: React.FC<BadgeProps> = ({ variant = "default", className, children, ...props }) => {
  return (
    <span
      className={cn("inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-medium", VARIANT_CLASSES[variant], className)}
      {...props}
    >
      {children}
    </span>
  )
}
