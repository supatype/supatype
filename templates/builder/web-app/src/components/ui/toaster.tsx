// Adapted from shadcn/ui (MIT, see LICENSE-shadcn-ui in this folder).
import { Toaster as Sonner, toast } from "sonner"

/** Mount once. Call `toast.success` or `toast.error` from anywhere. */
export function Toaster() {
  return (
    <Sonner
      theme="system"
      toastOptions={{
        unstyled: true,
        classNames: {
          toast: "flex w-full items-center gap-2 rounded-lg border border-border bg-popover p-4 font-sans text-sm text-foreground shadow-lg",
          error: "text-destructive-text",
        },
      }}
    />
  )
}

export { toast }
