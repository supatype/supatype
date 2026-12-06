import React from "react"
import { cn } from "./cn.js"
import { tk } from "./tokens.js"

const AVATAR_SIZES = { sm: "h-5 w-5 text-[0.55rem]", md: "h-6 w-6 text-[0.6rem]", lg: "h-9 w-9 text-xs" } as const

export interface AvatarProps extends React.HTMLAttributes<HTMLSpanElement> {
  initials: string
  size?: keyof typeof AVATAR_SIZES
}

/** Someone or something as its initials in a circle, where there is no picture of it. */
export function Avatar({ initials, size = "md", className, ...props }: AvatarProps): React.ReactElement {
  return (
    <span
      aria-hidden="true"
      className={cn(
        "flex shrink-0 items-center justify-center rounded-full font-semibold tracking-tight",
        tk.bgAvatar,
        tk.textForeground,
        AVATAR_SIZES[size],
        className,
      )}
      {...props}
    >
      {initials}
    </span>
  )
}
