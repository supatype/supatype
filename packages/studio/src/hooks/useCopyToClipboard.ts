import { useCallback, useEffect, useRef, useState } from "react"

/** How long a copy button says "Copied" before it goes back to its label. */
const COPIED_FOR_MS = 2000

/** Copy text, falling back to execCommand where navigator.clipboard is unavailable (http origins). */
async function writeClipboard(text: string): Promise<boolean> {
  const clipboard = typeof navigator === "undefined" ? undefined : navigator.clipboard
  if (clipboard !== undefined && typeof clipboard.writeText === "function") {
    try {
      await clipboard.writeText(text)
      return true
    } catch {
      // Fall through to the legacy copy path below.
    }
  }
  if (typeof document === "undefined") return false
  const textarea = document.createElement("textarea")
  textarea.value = text
  textarea.setAttribute("readonly", "")
  textarea.style.position = "fixed"
  textarea.style.top = "0"
  textarea.style.left = "0"
  textarea.style.width = "1px"
  textarea.style.height = "1px"
  textarea.style.opacity = "0"
  document.body.appendChild(textarea)
  textarea.focus()
  textarea.select()
  textarea.setSelectionRange(0, text.length)
  let copied = false
  try {
    copied = document.execCommand("copy")
  } catch {
    copied = false
  }
  textarea.remove()
  return copied
}

/**
 * Copies text to the clipboard and reports `copied` for a moment afterwards, for a copy button's
 * label or icon. A refused clipboard write leaves `copied` false rather than claiming success, and
 * the reset timer is cleared on unmount so it never sets state on a component that has gone.
 */
export function useCopyToClipboard(): { copied: boolean; copy: (text: string) => void } {
  const [copied, setCopied] = useState(false)
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)

  useEffect(() => () => {
    if (timer.current !== null) clearTimeout(timer.current)
  }, [])

  const copy = useCallback((text: string) => {
    void writeClipboard(text).then((ok) => {
      if (timer.current !== null) clearTimeout(timer.current)
      setCopied(ok)
      if (ok) timer.current = setTimeout(() => setCopied(false), COPIED_FOR_MS)
    })
  }, [])

  return { copied, copy }
}
