import { useCallback, useEffect, useState } from "react"
import { useLexicalComposerContext } from "@lexical/react/LexicalComposerContext"
import type { ElementNode } from "lexical"
import { $blockAtCaret } from "../blocks.js"

/**
 * What `read` makes of the editor's selection, kept up to date as the selection and the document
 * change. `read` runs inside an editor read; a result `same` calls equal to the last keeps the last,
 * so a toolbar tool redraws only when what it shows changes. Pass stable functions.
 */
export function useSelectionValue<T>(read: () => T, same: (a: T, b: T) => boolean): T {
  const [editor] = useLexicalComposerContext()
  const [value, setValue] = useState<T>(() => editor.getEditorState().read(read))
  useEffect(() => editor.registerUpdateListener(({ editorState }) => {
    const next = editorState.read(read)
    setValue((current) => (same(current, next) ? current : next))
  }), [editor, read, same])
  return value
}

/** What `read` makes of the block the caret is in: {@link useSelectionValue} for one block. */
export function useAtCaret<T>(read: (block: ElementNode | null) => T, same: (a: T, b: T) => boolean): T {
  const readBlock = useCallback(() => read($blockAtCaret()), [read])
  return useSelectionValue(readBlock, same)
}
