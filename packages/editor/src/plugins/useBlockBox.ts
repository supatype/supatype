import { useEffect, useState } from "react"
import type { NodeKey } from "lexical"
import { useLexicalComposerContext } from "@lexical/react/LexicalComposerContext"

/** Where a block sits on the window, in pixels. */
export interface BlockBox {
  top: number
  bottom: number
  left: number
  right: number
  /** Where the block drawn just above ends, or null when this is the first; the room a bar above this block has. */
  above: number | null
}

const sameBox = (a: BlockBox | null, b: BlockBox | null): boolean =>
  a === b || (a !== null && b !== null && a.top === b.top && a.bottom === b.bottom && a.left === b.left && a.right === b.right && a.above === b.above)

/**
 * Where the block with `key` is on the window, or null when it is not drawn. Measured again when
 * the page scrolls or resizes, when the editor changes and when the block itself changes size, so
 * a bar fixed to the window stays on its block.
 */
export function useBlockBox(key: NodeKey | null): BlockBox | null {
  const [editor] = useLexicalComposerContext()
  const [box, setBox] = useState<BlockBox | null>(null)
  useEffect(() => {
    const element = key === null ? null : editor.getElementByKey(key)
    const measure = (): void => {
      const target = key === null ? null : editor.getElementByKey(key)
      const rect = target?.getBoundingClientRect()
      const above = target?.previousElementSibling?.getBoundingClientRect().bottom ?? null
      const next = rect === undefined ? null : { top: rect.top, bottom: rect.bottom, left: rect.left, right: rect.right, above }
      setBox((current) => (sameBox(current, next) ? current : next))
    }
    measure()
    const watcher = typeof ResizeObserver === "function" && element !== null ? new ResizeObserver(measure) : null
    if (watcher !== null && element !== null) watcher.observe(element)
    window.addEventListener("scroll", measure, true)
    window.addEventListener("resize", measure)
    const stop = editor.registerUpdateListener(measure)
    return () => {
      watcher?.disconnect()
      window.removeEventListener("scroll", measure, true)
      window.removeEventListener("resize", measure)
      stop()
    }
  }, [editor, key])
  return box
}
