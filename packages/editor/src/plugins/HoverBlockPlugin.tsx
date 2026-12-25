import React, { useCallback, useEffect, useRef, useState } from "react"
import { createPortal } from "react-dom"
import { useLexicalComposerContext } from "@lexical/react/LexicalComposerContext"
import { $getRoot, type LexicalEditor, type NodeKey } from "lexical"
import { OPEN_INSERT_MENU_COMMAND } from "../dialog-commands.js"
import { useEditorParts } from "../parts.js"
import { isPortalHost, usePortalRoot } from "../portal-root.js"
import { DropLineView } from "./BlockToolbarPlugin.js"
import { keepSelection } from "./ToolbarPlugin.js"
import { CHROME_ATTRIBUTE } from "./useEditorFocused.js"
import { useBlockBox, type BlockBox } from "./useBlockBox.js"
import { useBlockDrag } from "./useBlockDrag.js"

/** The key of the top-level block that holds `target`, or null when it is outside every block. */
function topLevelKey(editor: LexicalEditor, target: EventTarget | null): NodeKey | null {
  const root = editor.getRootElement()
  if (root === null || !(target instanceof Node)) return null
  let element: Node | null = target
  while (element !== null && element.parentNode !== root) element = element.parentNode
  if (element === null) return null
  return editor.getEditorState().read(() => $getRoot().getChildrenKeys().find((key) => editor.getElementByKey(key) === element) ?? null)
}

/**
 * The top-level block under the pointer, or null. `gutter` is the element the grip and plus are in:
 * moving from the text onto it keeps the block, so the controls can be reached.
 */
function useHoveredBlock(editor: LexicalEditor, gutter: React.RefObject<HTMLElement | null>): { key: NodeKey | null; clear: () => void } {
  const portalRoot = usePortalRoot()
  const [key, setKey] = useState<NodeKey | null>(null)
  const clear = useCallback(() => { setKey(null) }, [])
  useEffect(() => {
    const move = (event: MouseEvent): void => { setKey(topLevelKey(editor, event.target)) }
    const leave = (event: MouseEvent): void => {
      const to = event.relatedTarget
      const toGutter = to instanceof Node && (gutter.current?.contains(to) === true || isPortalHost(portalRoot, to))
      if (!toGutter) setKey(null)
    }
    const stop = editor.registerRootListener((root, previous) => {
      previous?.removeEventListener("mousemove", move)
      previous?.removeEventListener("mouseleave", leave)
      root?.addEventListener("mousemove", move)
      root?.addEventListener("mouseleave", leave)
    })
    return () => {
      stop()
      editor.getRootElement()?.removeEventListener("mousemove", move)
      editor.getRootElement()?.removeEventListener("mouseleave", leave)
    }
  }, [editor, gutter, portalRoot])
  return { key, clear }
}

/**
 * Where the gutter sits for a block at `box`: ending at the block's left edge, level with its first
 * line. Hung from that edge by its own width rather than placed from the window's right: a classic
 * scrollbar makes the window wider than the page, and the gap it left lost the pointer on its way
 * to the plus.
 */
function gutterStyle(box: BlockBox): React.CSSProperties {
  return {
    position: "fixed",
    top: box.top,
    left: Math.max(box.left, 0),
    transform: "translateX(-100%)",
    display: "flex",
    gap: 2,
    paddingRight: 8,
    zIndex: 30,
  }
}

/** The faint outline round the hovered block. It takes no pointer events, so the text stays editable. */
function Outline({ box }: { box: BlockBox }): React.ReactElement {
  const style: React.CSSProperties = {
    position: "fixed",
    top: box.top - 1,
    left: box.left - 1,
    width: box.right - box.left + 2,
    height: box.bottom - box.top + 2,
    border: "1px solid var(--su-rt-accent, #2563eb)",
    borderRadius: 2,
    opacity: 0.35,
    pointerEvents: "none",
    zIndex: 20,
  }
  return <div aria-hidden="true" data-su-hover-outline="" style={style} />
}

/**
 * The chrome of a hovered block, in the Gutenberg manner: a faint outline round it, and a grip to
 * drag it by and a plus to add a block after it in the gutter to its left. Nothing is drawn while no
 * block is hovered. Drawn in the portal root, so a page's styles cannot reach it.
 */
export function HoverBlockPlugin({ anchor }: { anchor: HTMLElement }): React.ReactElement | null {
  const [editor] = useLexicalComposerContext()
  const { ToolButton, DragHandle } = useEditorParts()
  const portalRoot = usePortalRoot()
  const gutter = useRef<HTMLDivElement>(null)
  const { key, clear } = useHoveredBlock(editor, gutter)
  const drag = useBlockDrag(anchor)
  const box = useBlockBox(key)
  const shown = key !== null && box !== null && box.bottom >= 0 && box.top <= window.innerHeight
  return (
    <>
      {drag.line !== null && <DropLineView line={drag.line} />}
      {shown && createPortal(
        <>
          <Outline box={box} />
          <div ref={gutter} {...{ [CHROME_ATTRIBUTE]: "" }} data-su-hover-gutter="" style={gutterStyle(box)} onMouseLeave={clear}>
            <DragHandle label="Drag to move block" onDragStart={(event) => { drag.start(event, key) }} onDragEnd={drag.end}>⠿</DragHandle>
            <ToolButton label="Add block after" onMouseDown={keepSelection} onClick={() => { editor.dispatchCommand(OPEN_INSERT_MENU_COMMAND, { key, place: "after" }) }}>+</ToolButton>
          </div>
        </>,
        portalRoot,
      )}
    </>
  )
}
