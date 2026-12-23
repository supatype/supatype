import React, { useCallback, useRef } from "react"
import { useLexicalComposerContext } from "@lexical/react/LexicalComposerContext"
import { DraggableBlockPlugin_EXPERIMENTAL as DraggableBlockPlugin } from "@lexical/react/LexicalDraggableBlockPlugin"
import { $getNearestNodeFromDOMNode, type NodeKey } from "lexical"
import { OPEN_BLOCK_MENU_COMMAND, OPEN_INSERT_MENU_COMMAND } from "../dialog-commands.js"
import { useEditorParts } from "../parts.js"

/** The handle is placed by Lexical, which sets its display and position as the pointer moves. */
const HANDLE_STYLE: React.CSSProperties = { position: "absolute", top: 0, left: 0, display: "none", cursor: "grab", zIndex: 10 }
const LINE_STYLE: React.CSSProperties = { position: "absolute", top: 0, left: 0, height: 4, opacity: 0, pointerEvents: "none", background: "currentColor" }

/**
 * The handle beside the block under the pointer: plus to add something on a new line below it, and
 * the grip to drag the block or press for its menu. The same menu is on the toolbar for the block
 * the caret is in.
 */
export function BlockHandlePlugin({ anchor }: { anchor: HTMLElement }): React.ReactElement {
  const [editor] = useLexicalComposerContext()
  const { ToolButton } = useEditorParts()
  const handleRef = useRef<HTMLDivElement>(null)
  const lineRef = useRef<HTMLDivElement>(null)
  const blockRef = useRef<HTMLElement | null>(null)
  const isOnMenu = useCallback((element: HTMLElement) => handleRef.current?.contains(element) === true, [])
  const onElementChanged = useCallback((element: HTMLElement | null) => { blockRef.current = element }, [])
  const hoveredKey = (): NodeKey | undefined => {
    const element = blockRef.current
    if (element === null) return undefined
    return editor.getEditorState().read((): NodeKey | undefined => $getNearestNodeFromDOMNode(element)?.getKey())
  }
  const openMenu = (): void => {
    const key = hoveredKey()
    if (key !== undefined) editor.dispatchCommand(OPEN_BLOCK_MENU_COMMAND, key)
  }
  const openInsert = (): void => {
    const key = hoveredKey()
    if (key !== undefined) editor.dispatchCommand(OPEN_INSERT_MENU_COMMAND, { key, place: "after" })
  }
  return (
    <DraggableBlockPlugin
      anchorElem={anchor}
      menuRef={handleRef}
      targetLineRef={lineRef}
      isOnMenu={isOnMenu}
      onElementChanged={onElementChanged}
      menuComponent={(
        <div ref={handleRef} className="su-richtext-block-handle" style={HANDLE_STYLE}>
          <ToolButton label="Add below" onMouseDown={() => undefined} onClick={openInsert}>+</ToolButton>
          <span className="su-richtext-block-grip">
            <ToolButton label="Drag to move, or press for block actions" onMouseDown={() => undefined} onClick={openMenu}>⠿</ToolButton>
          </span>
        </div>
      )}
      targetLineComponent={<div ref={lineRef} className="su-richtext-drop-line" style={LINE_STYLE} />}
    />
  )
}
