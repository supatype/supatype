import React from "react"
import { cn } from "./cn.js"
import { tk } from "./tokens.js"

export const Skeleton: React.FC<React.HTMLAttributes<HTMLDivElement>> = ({ className, ...props }) => {
  return (
    <div
      className={cn("animate-pulse rounded-md", tk.bgSkeleton, className)}
      {...props}
    />
  )
}
