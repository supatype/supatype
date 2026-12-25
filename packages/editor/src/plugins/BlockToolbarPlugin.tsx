import React, { useState } from "react"
import { createPortal } from "react-dom"
import { useLexicalComposerContext } from "@lexical/react/LexicalComposerContext"
import { $moveBlockDown, $moveBlockUp } from "../block-actions.js"
import { OPEN_BLOCK_MENU_COMMAND } from "../dialog-commands.js"
import { viewportWidth } from "../floating.js"
import { usePortalRoot } from "../portal-root.js"
import { useEditorParts } from "../parts.js"
import { FloatingMenu, onBlock, turnIntoItems } from "./BlockMenuPlugin.js"
import { useBlockTarget, type BlockTarget } from "./block-target.js"
import { keepSelection } from "./ToolbarPlugin.js"
import { CHROME_ATTRIBUTE, useEditorFocused } from "./useEditorFocused.js"
import { useBlockBox, type BlockBox } from "./useBlockBox.js"
import { useBlockDrag, type BlockDrag } from "./useBlockDrag.js"
import { TextFormatTools } from "./TextFormatTools.js"

/** The gap between the bar and its block, and the bar's assumed height, for a block at the window's top edge. */
const BAR_GAP = 6
const BAR_HEIGHT = 40

/** The block's kind, glyph first. For a text kind, pressing it lists the kinds to turn the block into. */
function KindButton({ target, onPress }: { target: BlockTarget; onPress: (button: HTMLElement) => void }): React.ReactElement {
  const { ToolButton, BlockIcon } = useEditorParts()
  const turnable = target.kind !== null
  return (
    <ToolButton label={turnable ? `${target.label}, change block type` : target.label} onMouseDown={keepSelection} onClick={(event) => { onPress(event.currentTarget) }} disabled={!turnable}>
      <span aria-hidden="true">{target.icon === undefined ? target.glyph : <BlockIcon name={target.icon} />}</span> {target.label}
    </ToolButton>
  )
}

/** Move up and Move down, each off when the block has nowhere to go. */
function MoveButtons({ target }: { target: BlockTarget }): React.ReactElement {
  const [editor] = useLexicalComposerContext()
  const { ToolButton } = useEditorParts()
  return (
    <>
      <ToolButton label="Move up" onMouseDown={keepSelection} onClick={() => { onBlock($moveBlockUp)(editor, target.key) }} disabled={!target.canMoveUp}>↑</ToolButton>
      <ToolButton label="Move down" onMouseDown={keepSelection} onClick={() => { onBlock($moveBlockDown)(editor, target.key) }} disabled={!target.canMoveDown}>↓</ToolButton>
    </>
  )
}

/** The bar's buttons: kind, grip, moves, the text formats when asked for, and the block's menu, plus the kind list, open under the kind button. */
function BarButtons({ target, drag, anchor, formatting }: { target: BlockTarget; drag: BlockDrag; anchor: HTMLElement; formatting: boolean }): React.ReactElement {
  const [editor] = useLexicalComposerContext()
  const { DragHandle, ToolButton, ToolbarDivider } = useEditorParts()
  const [turning, setTurning] = useState<HTMLElement | null>(null)
  return (
    <>
      <KindButton target={target} onPress={setTurning} />
      <ToolbarDivider />
      <DragHandle label="Drag to move block" onDragStart={(event) => { drag.start(event, target.key) }} onDragEnd={drag.end}>⠿</DragHandle>
      <MoveButtons target={target} />
      {formatting && target.kind !== null && !target.nodeSelected && <><ToolbarDivider /><TextFormatTools nodeKey={target.key} anchor={anchor} /><ToolbarDivider /></>}
      <ToolButton label="More block actions" onMouseDown={keepSelection} onClick={() => { editor.dispatchCommand(OPEN_BLOCK_MENU_COMMAND, target.key) }}>⋮</ToolButton>
      {turning !== null && <FloatingMenu nodeKey={target.key} anchor={anchor} below={turning} label="Turn into" items={turnIntoItems(target.kind)} onClose={() => { setTurning(null) }} />}
    </>
  )
}

/**
 * A press in the bar keeps the text selection, except on the grip: a browser starts no drag from a
 * press whose default was prevented.
 */
function keepSelectionExceptGrip(event: React.MouseEvent<HTMLElement>): void {
  if (event.target instanceof Element && event.target.closest("[draggable='true']") !== null) return
  keepSelection(event)
}

/** How far inside a block's top-right corner a bar sits when there is no room above the block. */
const BAR_INSET = 4

/** Whether the gap above the block holds the bar, so that it covers none of the block above's text. */
function roomAbove(box: BlockBox): boolean {
  return box.above === null || box.top - BAR_GAP - BAR_HEIGHT >= box.above
}

/**
 * Where the bar is fixed for a block at `box`: its bottom edge just above the block when the gap
 * there holds it, else inside the block's top-right corner, so it never covers another block's
 * text. Either way it is at the block's right edge, clear of a toolbar the host draws at the left.
 * Kept on the window.
 */
function barStyle(box: BlockBox): React.CSSProperties {
  if (!roomAbove(box)) {
    return { position: "fixed", top: Math.max(box.top + BAR_INSET, 0), right: Math.max(viewportWidth() - box.right + BAR_INSET, BAR_GAP), zIndex: 40 }
  }
  return {
    position: "fixed",
    top: Math.max(box.top - BAR_GAP, BAR_HEIGHT),
    right: Math.max(viewportWidth() - box.right, BAR_GAP),
    transform: "translateY(-100%)",
    zIndex: 40,
  }
}

/** The bar over its block, portaled to the page so no frame of the host can cut it off. Nothing while the block is off screen. */
function PlacedBar({ target, drag, anchor, formatting }: { target: BlockTarget; drag: BlockDrag; anchor: HTMLElement; formatting: boolean }): React.ReactElement | null {
  const { FloatingToolbar } = useEditorParts()
  const box = useBlockBox(target.key)
  const portalRoot = usePortalRoot()
  if (box === null || box.bottom < 0 || box.top > window.innerHeight) return null
  return createPortal(
    <div {...{ [CHROME_ATTRIBUTE]: "" }} style={barStyle(box)} onMouseDown={keepSelectionExceptGrip}>
      <FloatingToolbar aria-label="Block">
        <BarButtons target={target} drag={drag} anchor={anchor} formatting={formatting} />
      </FloatingToolbar>
    </div>,
    portalRoot,
  )
}

/** The line that shows where a dragged block would land. */
export function DropLineView({ line }: { line: NonNullable<BlockDrag["line"]> }): React.ReactElement {
  const portalRoot = usePortalRoot()
  return createPortal(
    <div
      aria-hidden="true"
      className="su-richtext-drop-line"
      style={{ position: "fixed", top: line.top - 1, left: line.left, width: line.width, height: 2, background: "var(--su-rt-accent, #2563eb)", pointerEvents: "none", zIndex: 40 }}
    />,
    portalRoot,
  )
}

/**
 * The Gutenberg-style bar above the top-level block that holds the caret or is the selected node,
 * shown while editing with the editor focused or a block node selected: the block's kind, a grip to
 * drag it by, Move up and down, and its menu. It also draws the drop line while a block is dragged.
 */
export function BlockToolbarPlugin({ anchor, formatting }: { anchor: HTMLElement; formatting: boolean }): React.ReactElement {
  const target = useBlockTarget()
  const focused = useEditorFocused()
  const drag = useBlockDrag(anchor)
  const shown = target !== null && (focused || target.nodeSelected || drag.dragging)
  return (
    <>
      {shown && <PlacedBar target={target} drag={drag} anchor={anchor} formatting={formatting} />}
      {drag.line !== null && <DropLineView line={drag.line} />}
    </>
  )
}
