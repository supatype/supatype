import { $getSelection, $isRangeSelection, $isRootNode, type ElementNode, type LexicalEditor } from "lexical"
import { $setBlocksType } from "@lexical/selection"

/**
 * The block the caret is in: a paragraph, a heading, a code block. Inside a table it is the block in
 * the cell, because Lexical treats each cell as a root of its own. Null with no caret.
 */
export function $blockAtCaret(): ElementNode | null {
  const selection = $getSelection()
  if (!$isRangeSelection(selection)) return null
  const anchor = selection.anchor.getNode()
  return $isRootNode(anchor) ? null : anchor.getTopLevelElement()
}

/** Turns the blocks the selection touches into the block `create` makes. */
export function setSelectedBlocks(editor: LexicalEditor, create: () => ElementNode): void {
  editor.update(() => {
    const selection = $getSelection()
    if ($isRangeSelection(selection)) $setBlocksType(selection, create)
  })
}
