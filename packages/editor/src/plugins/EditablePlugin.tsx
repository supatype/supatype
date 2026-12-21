import { useEffect } from "react"
import { useLexicalComposerContext } from "@lexical/react/LexicalComposerContext"

/**
 * Keeps the editor's editable state on the `editable` prop. Lexical reads `initialConfig` on mount
 * only, so a change to the prop after it swapped the toolbar but left the content as it was.
 */
export function EditablePlugin({ editable }: { editable: boolean }): null {
  const [editor] = useLexicalComposerContext()
  useEffect(() => {
    editor.setEditable(editable)
  }, [editor, editable])
  return null
}
