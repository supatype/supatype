import { useLayoutEffect } from "react"
import { useLexicalComposerContext } from "@lexical/react/LexicalComposerContext"
import type { LexicalEditor } from "lexical"

/**
 * Make `element` the text box the editor's own content editable would have been. Lexical does not do
 * this itself, so without it the browser takes no typing. Returns the way to take it all off again.
 */
function makeTextbox(editor: LexicalEditor, element: HTMLElement): () => void {
  const follow = (editable: boolean): void => { element.setAttribute("contenteditable", String(editable)) }
  follow(editor.isEditable())
  element.setAttribute("role", "textbox")
  element.setAttribute("aria-multiline", "true")
  const stop = editor.registerEditableListener(follow)
  return () => {
    stop()
    for (const name of ["contenteditable", "role", "aria-multiline"]) element.removeAttribute(name)
  }
}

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
    const restore = makeTextbox(editor, rootElement)
    return () => { restore(); editor.setRootElement(null) }
  }, [editor, rootElement])
  return null
}
