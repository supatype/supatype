import { useEffect } from "react"
import { CLICK_COMMAND, COMMAND_PRIORITY_LOW, type EditorConfig, type NodeKey } from "lexical"
import { useLexicalComposerContext } from "@lexical/react/LexicalComposerContext"
import { useLexicalNodeSelection } from "@lexical/react/useLexicalNodeSelection"

/** A class the theme names under `key`, or nothing. */
export function themeClass(config: EditorConfig, key: string): string | undefined {
  const value: unknown = config.theme[key]
  return typeof value === "string" && value !== "" ? value : undefined
}

/** The classes given, without the empty ones, as one class attribute. */
export function joinClasses(...classes: (string | undefined)[]): string {
  return classes.filter((c) => c !== undefined && c !== "").join(" ")
}

/**
 * Whether the block node `nodeKey` is selected. Clicking it selects it on its own, or adds it to the
 * selection with Shift held, so it can be deleted or changed like text.
 */
export function useClickToSelect(nodeKey: NodeKey): boolean {
  const [editor] = useLexicalComposerContext()
  const [selected, setSelected, clearSelection] = useLexicalNodeSelection(nodeKey)
  useEffect(() => editor.registerCommand(CLICK_COMMAND, (event) => {
    const element = editor.getElementByKey(nodeKey)
    if (element === null || !(event.target instanceof Node) || !element.contains(event.target)) return false
    if (!event.shiftKey) clearSelection()
    setSelected(true)
    return true
  }, COMMAND_PRIORITY_LOW), [clearSelection, editor, nodeKey, setSelected])
  return selected
}
