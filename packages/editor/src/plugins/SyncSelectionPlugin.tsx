import { useEffect } from "react"
import { useLexicalComposerContext } from "@lexical/react/LexicalComposerContext"

/** The key code a browser reports while an input method is composing, when it does not say so itself. */
const COMPOSING_KEY_CODE = 229

/**
 * Lexical learns where the caret is from `selectionchange`, which the browser sends some time after
 * the caret has moved. A key that arrives first (straight after a click, or after Home) was handled
 * against the old caret, which could throw it to another block. So before a key is handled, Lexical
 * is told to read the caret now. The listener runs before Lexical's own because it captures.
 */
export function SyncSelectionPlugin(): null {
  const [editor] = useLexicalComposerContext()
  useEffect(() => {
    const sync = (event: KeyboardEvent): void => {
      if (event.isComposing || event.keyCode === COMPOSING_KEY_CODE) return
      editor.getRootElement()?.ownerDocument.dispatchEvent(new Event("selectionchange"))
    }
    const stop = editor.registerRootListener((root, previous) => {
      previous?.removeEventListener("keydown", sync, true)
      root?.addEventListener("keydown", sync, true)
    })
    return () => {
      stop()
      editor.getRootElement()?.removeEventListener("keydown", sync, true)
    }
  }, [editor])
  return null
}
