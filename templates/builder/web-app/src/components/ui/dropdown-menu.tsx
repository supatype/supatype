// Adapted from shadcn/ui (MIT, see LICENSE-shadcn-ui in this folder).
import * as Primitive from "@radix-ui/react-dropdown-menu"
import { cn } from "@supatype/ui"
import type { ComponentProps } from "react"

export const DropdownMenu = Primitive.Root
export const DropdownMenuTrigger = Primitive.Trigger

export function DropdownMenuContent({ className, ...props }: ComponentProps<typeof Primitive.Content>) {
  return (
    <Primitive.Portal>
      <Primitive.Content
        sideOffset={4}
        className={cn("z-50 min-w-48 rounded-lg border border-border bg-popover p-1 text-sm text-foreground shadow-lg", className)}
        {...props}
      />
    </Primitive.Portal>
  )
}

export function DropdownMenuLabel({ className, ...props }: ComponentProps<typeof Primitive.Label>) {
  return <Primitive.Label className={cn("truncate px-2 py-1.5 text-muted-foreground", className)} {...props} />
}

export function DropdownMenuItem({ className, ...props }: ComponentProps<typeof Primitive.Item>) {
  return (
    <Primitive.Item
      className={cn("cursor-pointer rounded-md px-2 py-1.5 outline-none select-none data-[highlighted]:bg-accent", className)}
      {...props}
    />
  )
}
