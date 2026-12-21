import { $getSelection, $isRangeSelection, type ElementNode, type LexicalEditor } from "lexical"
import { $setBlocksType } from "@lexical/selection"

/** Turns the blocks the selection touches into the block `create` makes. */
export function setSelectedBlocks(editor: LexicalEditor, create: () => ElementNode): void {
  editor.update(() => {
    const selection = $getSelection()
    if ($isRangeSelection(selection)) $setBlocksType(selection, create)
  })
}
