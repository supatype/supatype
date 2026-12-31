import React, { useCallback, useLayoutEffect, useRef, useState } from "react"
import { useOutsidePress } from "@supatype/editor"
import { cn } from "../lib/utils.js"
import { IconMoreHorizontal } from "./icons.js"
import { IconButton, Popover, type ButtonLook } from "./ui.js"

/**
 * A "..." button and the panel it opens, for settings most people leave alone. Unlike a menu it may
 * hold fields. The panel lines up with the button's right edge, above it when the button is in the lower
 * half of the window; a press outside or Escape closes it. Give `shown` to open it from elsewhere too.
 */
export function MorePopover({ label, size = "icon", shown, children }: {
  label: string
  shown?: { open: boolean; setOpen: (open: boolean) => void }
  children: React.ReactNode
} & Pick<ButtonLook, "size">): React.ReactElement {
  const [own, setOwn] = useState(false)
  const { open, setOpen } = shown ?? { open: own, setOpen: setOwn }
  const [above, setAbove] = useState(false)
  const ref = useRef<HTMLDivElement>(null)
  const close = useCallback(() => { setOpen(false) }, [setOpen])
  useLayoutEffect(() => {
    if (open && ref.current !== null) setAbove(ref.current.getBoundingClientRect().top > window.innerHeight / 2)
  }, [open])
  useOutsidePress(ref, close)
  return (
    <div ref={ref} className="relative" onKeyDown={(e) => { if (e.key === "Escape") close() }}>
      <IconButton label={label} size={size} aria-haspopup="dialog" aria-expanded={open} onClick={() => { setOpen(!open) }}>
        <IconMoreHorizontal size={16} />
      </IconButton>
      {open && <Popover role="dialog" aria-label={label} className={cn("left-auto w-64 space-y-2 p-3", above && "bottom-full top-auto mb-1 mt-0")}>{children}</Popover>}
    </div>
  )
}
