import { useEffect, useState } from "react"
import { useLexicalComposerContext } from "@lexical/react/LexicalComposerContext"
import { isPortalHost, usePortalRoot } from "../portal-root.js"

/** Marks the editor's floating chrome (its bars and menus), so moving focus into it is not leaving the editor. */
export const CHROME_ATTRIBUTE = "data-su-richtext-chrome"

/** True when `target` is part of the editor's own chrome. */
function inChrome(target: EventTarget | null): boolean {
  return target instanceof Element && target.closest(`[${CHROME_ATTRIBUTE}]`) !== null
}

/**
 * Whether the editor, or a bar or menu of its own, has focus. The block toolbar shows only then, so
 * it goes when the user clicks elsewhere, and stays while they use one of its menus.
 */
export function useEditorFocused(): boolean {
  const [editor] = useLexicalComposerContext()
  const portalRoot = usePortalRoot()
  const [focused, setFocused] = useState(false)
  useEffect(() => {
    const owns = (target: EventTarget | null): boolean =>
      target instanceof Node && (editor.getRootElement()?.contains(target) === true || inChrome(target) || isPortalHost(portalRoot, target))
    const onIn = (event: FocusEvent): void => { setFocused(owns(event.target)) }
    const onOut = (event: FocusEvent): void => { setFocused(owns(event.relatedTarget)) }
    setFocused(owns(document.activeElement))
    document.addEventListener("focusin", onIn)
    document.addEventListener("focusout", onOut)
    return () => { document.removeEventListener("focusin", onIn); document.removeEventListener("focusout", onOut) }
  }, [editor, portalRoot])
  return focused
}
