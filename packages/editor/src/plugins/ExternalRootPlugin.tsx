import { useLayoutEffect } from "react"
import { useLexicalComposerContext } from "@lexical/react/LexicalComposerContext"

/**
 * Mounts the editor on an element that already exists, such as a heading in a customer's page, in
 * place of the editing area the editor would render itself. It is given to `RichTextPlugin` as its
 * content editable, so the plugin still registers rich text and draws the block nodes. It renders
 * nothing, and lets go of the element when it unmounts.
 */
export function ExternalRootPlugin({ rootElement }: { rootElement: HTMLElement }): null {
  const [editor] = useLexicalComposerContext()
  useLayoutEffect(() => {
    editor.setRootElement(rootElement)
    return () => { editor.setRootElement(null) }
  }, [editor, rootElement])
  return null
}
