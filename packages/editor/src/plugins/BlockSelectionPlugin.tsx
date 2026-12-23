import { useEffect, useRef } from "react"
import { useLexicalComposerContext } from "@lexical/react/LexicalComposerContext"
import { $getSelection, $isNodeSelection, type EditorState } from "lexical"
import { useBlockConfig } from "../block-config.js"
import type { OnSelectBlock, SelectedBlockNode } from "../block-types.js"
import { $isSupatypeBlockNode, writeBlock } from "../nodes/SupatypeBlockNode.js"

/** The one readable block node that is the selected node, as the host is told of it, or null. */
function $selectedBlockNode(write: (key: string, next: SelectedBlockNode["block"]) => void): SelectedBlockNode | null {
  const selection = $getSelection()
  if (!$isNodeSelection(selection)) return null
  const [node, ...others] = selection.getNodes()
  if (node === undefined || others.length > 0 || !$isSupatypeBlockNode(node) || node.isUnreadable()) return null
  const key = node.getKey()
  return { key, block: node.getBlock(), onChange: (next) => { write(key, next) } }
}

/**
 * Tells the host which block node is the selected node: when one becomes it, again when its entry
 * changes, and with null when none is any more (also when the editor goes away). The host is read
 * through a ref, so a callback made anew on each render does not start the reporting over.
 */
export function BlockSelectionPlugin(): null {
  const [editor] = useLexicalComposerContext()
  const { onSelectBlock } = useBlockConfig()
  const host = useRef<OnSelectBlock | undefined>(onSelectBlock)
  host.current = onSelectBlock
  const enabled = onSelectBlock !== undefined
  useEffect(() => {
    if (!enabled) return undefined
    let last: SelectedBlockNode | null = null
    const check = (state: EditorState): void => {
      const next = state.read(() => $selectedBlockNode((key, entry) => { writeBlock(editor, key, entry) }))
      if (next?.key === last?.key && next?.block === last?.block) return
      last = next
      host.current?.(next)
    }
    check(editor.getEditorState())
    const stop = editor.registerUpdateListener(({ editorState }) => { check(editorState) })
    return () => { stop(); if (last !== null) host.current?.(null) }
  }, [editor, enabled])
  return null
}
