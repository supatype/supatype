import {
  $createParagraphNode,
  $getRoot,
  $getSelection,
  $isElementNode,
  $isNodeSelection,
  $isParagraphNode,
  $isRangeSelection,
  $isRootNode,
  $parseSerializedNode,
  type LexicalNode,
  type SerializedElementNode,
  type SerializedLexicalNode,
} from "lexical"
import { $isHeadingNode, $isQuoteNode } from "@lexical/rich-text"
import { $isListNode } from "@lexical/list"
import { $isCodeNode } from "@lexical/code-core"

/** The block at the top of the document that holds `node`: a table rather than a cell's paragraph. */
export function $rootBlockOf(node: LexicalNode): LexicalNode | null {
  let current = node
  for (let parent = current.getParent(); parent !== null && !$isRootNode(parent); parent = current.getParent()) current = parent
  return $isRootNode(current) ? null : current
}

/** The top-level block the caret or the selected image or embed is in, or null with no selection. */
export function $selectedRootBlock(): LexicalNode | null {
  const selection = $getSelection()
  const node = $isRangeSelection(selection) ? selection.anchor.getNode() : $isNodeSelection(selection) ? selection.getNodes()[0] : undefined
  return node === undefined ? null : $rootBlockOf(node)
}

/**
 * The key of the turn-into command that names the block's own kind, so the menu leaves it out, or
 * null when the block cannot be turned into another kind: a table, an image, an embed, a divider.
 */
export function $blockKindOf(node: LexicalNode): string | null {
  if ($isParagraphNode(node)) return "paragraph"
  if ($isHeadingNode(node)) return node.getTag()
  if ($isQuoteNode(node)) return "quote"
  if ($isCodeNode(node)) return "code"
  if ($isListNode(node)) return node.getListType() === "number" ? "numbered-list" : "bullet-list"
  return null
}

/** The node and everything inside it, as saved JSON. */
function $serialize(node: LexicalNode): SerializedLexicalNode {
  if (!$isElementNode(node)) return node.exportJSON()
  const json: SerializedElementNode = { ...node.exportJSON(), children: node.getChildren().map($serialize) }
  return json
}

export function $moveBlockUp(node: LexicalNode): void {
  node.getPreviousSibling()?.insertBefore(node)
}

export function $moveBlockDown(node: LexicalNode): void {
  node.getNextSibling()?.insertAfter(node)
}

/** Puts a copy of the block and all it holds straight after it. */
export function $duplicateBlock(node: LexicalNode): void {
  node.insertAfter($parseSerializedNode($serialize(node)))
}

/** Removes the block, leaving an empty line when it was the last one, and the caret where it was. */
export function $deleteBlock(node: LexicalNode): void {
  const next = node.getNextSibling() ?? node.getPreviousSibling()
  node.remove()
  const root = $getRoot()
  const target = next ?? root.append($createParagraphNode()).getFirstChild()
  if ($isElementNode(target)) target.selectStart()
  else root.selectEnd()
}

/**
 * Moves the block to position `index` among the document's top-level blocks, counted before it is
 * taken out: `index` is where a drop line sat. One edit, so one undo puts it back.
 */
export function $moveBlockTo(node: LexicalNode, index: number): void {
  const before = $getRoot().getChildAtIndex(index)
  if (before === null) $getRoot().append(node)
  else if (!before.is(node)) before.insertBefore(node)
}
