import {
  $createParagraphNode,
  $getRoot,
  $getSelection,
  $insertNodes,
  $isElementNode,
  $isRangeSelection,
  $isRootNode,
  type ElementNode,
  type LexicalEditor,
  type LexicalNode,
} from "lexical"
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

/**
 * Puts a block node where the caret is, or at the end when the editor has no selection, and the
 * caret in the line after it, adding one when the block is last so there is somewhere to keep writing.
 */
export function $insertBlockNode(node: LexicalNode): void {
  if ($getSelection() === null) $getRoot().append(node)
  else $insertNodes([node])
  const next = node.getNextSibling() ?? node.insertAfter($createParagraphNode())
  if ($isElementNode(next)) next.selectStart()
}

/** Turns the blocks the selection touches into the block `create` makes. */
export function setSelectedBlocks(editor: LexicalEditor, create: () => ElementNode): void {
  editor.update(() => {
    const selection = $getSelection()
    if ($isRangeSelection(selection)) $setBlocksType(selection, create)
  })
}
