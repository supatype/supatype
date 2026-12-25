import React, { useCallback, useEffect, useRef } from "react"
import { createPortal } from "react-dom"
import { useLexicalComposerContext } from "@lexical/react/LexicalComposerContext"
import { $createParagraphNode, $getRoot, $getSelection, $isParagraphNode, $isRangeSelection, type LexicalEditor, type NodeKey } from "lexical"
import { $selectedRootBlock } from "../block-actions.js"
import { OPEN_INSERT_MENU_COMMAND } from "../dialog-commands.js"
import { usePortalRoot } from "../portal-root.js"
import { useEditorParts } from "../parts.js"
import { keepSelection } from "./ToolbarPlugin.js"
import { useSelectionValue } from "./caret.js"
import { CHROME_ATTRIBUTE, useEditorFocused } from "./useEditorFocused.js"
import { useBlockBox } from "./useBlockBox.js"

/** The key of the empty paragraph that holds the caret, or null. */
function $emptyLineAtCaret(): NodeKey | null {
  const block = $selectedRootBlock()
  const selection = $getSelection()
  return $isParagraphNode(block) && block.getTextContentSize() === 0 && $isRangeSelection(selection) ? block.getKey() : null
}

const sameKey = (a: NodeKey | null, b: NodeKey | null): boolean => a === b

/** The button's size and the gap kept from the line's right edge, in pixels. */
const PLUS_SIZE = 28
const PLUS_INSET = 8

/**
 * A plus at the right end of an empty line that holds the caret, as WordPress shows one. Pressing
 * it lists what can be inserted, and the pick goes into that line. Pressing does not move focus off
 * the line, so the caret is still there when the pick runs.
 */
export function EmptyLineInserter(): React.ReactElement | null {
  const [editor] = useLexicalComposerContext()
  const { ToolButton } = useEditorParts()
  const key = useSelectionValue($emptyLineAtCaret, sameKey)
  const focused = useEditorFocused()
  const box = useBlockBox(key)
  const portalRoot = usePortalRoot()
  if (key === null || !focused || box === null || box.bottom < 0 || box.top > window.innerHeight) return null
  const style: React.CSSProperties = { position: "fixed", top: box.top, left: Math.max(box.left, box.right - PLUS_SIZE - PLUS_INSET), zIndex: 30 }
  return createPortal(
    <div {...{ [CHROME_ATTRIBUTE]: "" }} style={style}>
      <ToolButton label="Add block" onMouseDown={keepSelection} onClick={() => { editor.dispatchCommand(OPEN_INSERT_MENU_COMMAND, { key, place: "caret" }) }}>+</ToolButton>
    </div>,
    portalRoot,
  )
}

/** The key of the last block, adding an empty line first when the document has none. */
function lastBlockKey(editor: LexicalEditor): NodeKey | null {
  editor.update(() => { if ($getRoot().getLastChild() === null) $getRoot().append($createParagraphNode()) }, { discrete: true })
  return editor.getEditorState().read(() => $getRoot().getLastChild()?.getKey() ?? null)
}

/**
 * "+ Add block" under the last block. Pressing it lists what can be inserted, and the pick goes on
 * a new line after the last block (the last line itself when it is empty).
 */
export function BlockAppender(): React.ReactElement {
  const [editor] = useLexicalComposerContext()
  const { AppendButton } = useEditorParts()
  const row = useRef<HTMLDivElement>(null)
  const open = useCallback(() => {
    const key = lastBlockKey(editor)
    if (key === null) return
    editor.dispatchCommand(OPEN_INSERT_MENU_COMMAND, { key, place: "after", ...(row.current !== null && { from: row.current }) })
  }, [editor])
  return (
    <div ref={row} style={{ padding: "0 var(--su-rt-pad-x, 1rem) var(--su-rt-pad-y, 0.75rem)" }}>
      <AppendButton label="Add block at the end" onMouseDown={keepSelection} onClick={open}>+ Add block</AppendButton>
    </div>
  )
}

/**
 * Tells the host, while the editor has focus, how to open its insert menu, and null when focus
 * leaves, so a button of the host's (a page's "+") can open the menu of whichever editor is being
 * written in. The menu opens on a new line after the block that holds the caret.
 */
export function InserterReporter({ report }: { report: (open: (() => void) | null) => void }): null {
  const [editor] = useLexicalComposerContext()
  const focused = useEditorFocused()
  useEffect(() => {
    if (!focused) { report(null); return }
    report(() => {
      const key = editor.getEditorState().read(() => $selectedRootBlock()?.getKey() ?? null) ?? lastBlockKey(editor)
      if (key !== null) editor.dispatchCommand(OPEN_INSERT_MENU_COMMAND, { key, place: "after" })
    })
    return () => { report(null) }
  }, [editor, focused, report])
  return null
}
