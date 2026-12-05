import React from "react"
import { clsx } from "clsx"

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
      className={clsx(
        "flex shrink-0 items-center justify-center rounded-full bg-neutral-200 font-semibold tracking-tight text-neutral-900 dark:bg-neutral-700 dark:text-neutral-100",
        AVATAR_SIZES[size],
        className,
      )}
      {...props}
    >
      {initials}
    </span>
  )
}
