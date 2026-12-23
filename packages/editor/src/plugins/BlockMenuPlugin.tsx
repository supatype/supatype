import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react"
import { createPortal } from "react-dom"
import { useLexicalComposerContext } from "@lexical/react/LexicalComposerContext"
import {
  $createRangeSelection,
  $getNodeByKey,
  $isElementNode,
  $isTextNode,
  $setSelection,
  COMMAND_PRIORITY_EDITOR,
  type ElementNode,
  type LexicalEditor,
  type LexicalNode,
  type NodeKey,
} from "lexical"
import {
  $blockKindOf,
  $deleteBlock,
  $duplicateBlock,
  $moveBlockDown,
  $moveBlockUp,
  $selectedRootBlock,
} from "../block-actions.js"
import { BLOCK_KIND_COMMANDS } from "../commands.js"
import { OPEN_BLOCK_MENU_COMMAND } from "../dialog-commands.js"
import { usePortalRoot } from "../portal-root.js"
import { useEditorParts, useOutsidePress } from "../parts.js"
import { keepSelection } from "./ToolbarPlugin.js"

/** One entry of a floating menu: what it is called and what it does with the block it opened beside. */
export interface BlockMenuItem {
  key: string
  label: string
  run: (editor: LexicalEditor, key: NodeKey) => void
}

/** An action on the block with `key`, as one undoable edit. */
export const onBlock = (action: (node: LexicalNode) => void) => (editor: LexicalEditor, key: NodeKey): void => {
  editor.update(() => {
    const node = $getNodeByKey(key)
    if (node !== null) action(node)
  })
}

/** Where a selection starts or ends at `node`: inside a text or element, or beside anything else. */
function edgeOf(node: LexicalNode, atEnd: boolean): { key: NodeKey; offset: number; type: "text" | "element" } {
  if ($isTextNode(node)) return { key: node.getKey(), offset: atEnd ? node.getTextContentSize() : 0, type: "text" }
  if ($isElementNode(node)) return { key: node.getKey(), offset: atEnd ? node.getChildrenSize() : 0, type: "element" }
  const index = node.getIndexWithinParent()
  return { key: node.getParentOrThrow().getKey(), offset: atEnd ? index + 1 : index, type: "element" }
}

/** Selects all of `block`, so a command on the selection changes every line of a list, not one. */
function $selectWhole(block: ElementNode): void {
  const first = block.getFirstDescendant()
  const last = block.getLastDescendant()
  if (first === null || last === null) { block.selectStart(); return }
  const selection = $createRangeSelection()
  const start = edgeOf(first, false)
  const end = edgeOf(last, true)
  selection.anchor.set(start.key, start.offset, start.type)
  selection.focus.set(end.key, end.offset, end.type)
  $setSelection(selection)
}

/** Turns the block into another kind with the toolbar's own command, run on the whole block. */
const turnInto = (command: (typeof BLOCK_KIND_COMMANDS)[number]): BlockMenuItem => ({
  key: `turn-${command.key}`,
  label: `Turn into ${command.label.toLowerCase()}`,
  run: (editor, key) => {
    editor.update(() => {
      const node = $getNodeByKey(key)
      if ($isElementNode(node)) $selectWhole(node)
    }, { discrete: true })
    command.run(editor)
  },
})

/** The "turn into" entries for a block of kind `kind`: every kind it is not. A block that has no kind (a table) is offered none. */
export function turnIntoItems(kind: string | null): BlockMenuItem[] {
  return kind === null ? [] : BLOCK_KIND_COMMANDS.filter((command) => command.key !== kind).map(turnInto)
}

/** What the menu offers for the block with `key`: only moves it can make, and only kinds it is not. */
function blockMenuItems(editor: LexicalEditor, key: NodeKey): BlockMenuItem[] {
  return editor.getEditorState().read(() => {
    const node = $getNodeByKey(key)
    if (node === null) return []
    const kind = $blockKindOf(node)
    return [
      ...(node.getPreviousSibling() !== null ? [{ key: "up", label: "Move up", run: onBlock($moveBlockUp) }] : []),
      ...(node.getNextSibling() !== null ? [{ key: "down", label: "Move down", run: onBlock($moveBlockDown) }] : []),
      { key: "duplicate", label: "Duplicate", run: onBlock($duplicateBlock) },
      { key: "delete", label: "Delete", run: onBlock($deleteBlock) },
      ...turnIntoItems(kind),
    ]
  })
}

/** The space kept between the menu and the window's edge, in pixels. */
const WINDOW_GAP = 8
/** How far right of the editor's left edge the menu opens, in pixels. */
const MENU_INSET = 28

/** The gap between a button and the menu opened below it, in pixels. */
const BELOW_GAP = 4

/** What a menu is placed by: the block it opens beside, the editor's edge, and a button to open under instead of beside the block. */
interface MenuTarget { key: NodeKey; anchor: HTMLElement; below: HTMLElement | undefined }

/** Where the menu sits on the window: its top and left edges, in pixels. */
interface MenuPlace { top: number; left: number }

/**
 * Where the menu opens on the window: level with the block, or moved up as far as it must go to end
 * above the window's bottom edge, but never past its top edge.
 */
function menuPlace(blockTop: number, editorLeft: number, menuHeight: number): MenuPlace {
  const highest = window.innerHeight - menuHeight - WINDOW_GAP
  return { top: Math.max(WINDOW_GAP, Math.min(blockTop, highest)), left: editorLeft + MENU_INSET }
}

/**
 * Places the menu in `ref` beside the block with `key`, once it is drawn and its height is known.
 * Measured before the page is painted, so the menu never shows in the wrong place.
 */
function useMenuPlace(target: MenuTarget, ref: React.RefObject<HTMLElement | null>, close: () => void): MenuPlace {
  const [editor] = useLexicalComposerContext()
  const { key, anchor, below } = target
  const [place, setPlace] = useState<MenuPlace>({ top: 0, left: 0 })
  useLayoutEffect(() => {
    const measure = (): void => {
      const block = editor.getElementByKey(key)
      const menu = ref.current
      if (menu === null) return
      const box = block?.getBoundingClientRect()
      if (block === null || box === undefined || !block.isConnected || box.bottom < 0 || box.top > window.innerHeight) { close(); return }
      const top = below === undefined ? box.top : below.getBoundingClientRect().bottom + BELOW_GAP
      const next = menuPlace(top, anchor.getBoundingClientRect().left, menu.getBoundingClientRect().height)
      setPlace((current) => (current.top === next.top && current.left === next.left ? current : next))
    }
    measure()
    // Scrolling or resizing moves the menu with its block. Scrolling the menu's own list changes nothing.
    const onScroll = (event: Event): void => { if (ref.current === null || !event.composedPath().includes(ref.current)) measure() }
    window.addEventListener("scroll", onScroll, true)
    window.addEventListener("resize", measure)
    return () => { window.removeEventListener("scroll", onScroll, true); window.removeEventListener("resize", measure) }
  }, [editor, key, anchor, below, ref, close])
  return place
}

/** Where each movement key takes the highlight, in a menu of `count` items. */
const MENU_MOVES: Readonly<Record<string, (index: number, count: number) => number>> = {
  ArrowDown: (index, count) => (index + 1) % count,
  ArrowUp: (index, count) => (index - 1 + count) % count,
  Home: () => 0,
  End: (_index, count) => count - 1,
}

/** Up, Down, Home and End move through the menu; Enter and Space pick; Escape closes. */
function useMenuKeys(count: number, pick: (index: number) => void, close: () => void): {
  active: number
  setActive: (index: number) => void
  onKeyDown: (event: React.KeyboardEvent) => void
} {
  const [active, setActive] = useState(0)
  const onKeyDown = (event: React.KeyboardEvent): void => {
    const move = MENU_MOVES[event.key]
    if (move !== undefined) setActive(move(active, count))
    else if (event.key === "Enter" || event.key === " ") pick(active)
    else if (event.key === "Escape") close()
    else return
    event.preventDefault()
  }
  return { active, setActive, onKeyDown }
}

/** A floating menu's entries, the block it opens beside and the name it is read out by. */
export interface FloatingMenuProps {
  nodeKey: NodeKey
  anchor: HTMLElement
  /** A button the menu opens under, instead of beside the block: the appender's. */
  below?: HTMLElement | undefined
  label: string
  items: readonly BlockMenuItem[]
  onClose: () => void
}

/**
 * A menu beside a block: the block's own actions, or the things to insert. It opens over the page,
 * not inside the editor, so a frame that hides what spills over its edge cannot cut it off.
 */
export function FloatingMenu({ nodeKey, anchor, below, label, items, onClose }: FloatingMenuProps): React.ReactElement {
  const [editor] = useLexicalComposerContext()
  const { Menu, MenuItem } = useEditorParts()
  const ref = useRef<HTMLDivElement>(null)
  const { top, left } = useMenuPlace({ key: nodeKey, anchor, below }, ref, onClose)
  const portalRoot = usePortalRoot()
  const pick = (index: number): void => {
    const item = items[index]
    onClose()
    if (item !== undefined) item.run(editor, nodeKey)
    editor.focus()
  }
  const { active, setActive, onKeyDown } = useMenuKeys(items.length, pick, () => { onClose(); editor.focus() })
  useOutsidePress(ref, onClose)
  useEffect(() => { ref.current?.focus({ preventScroll: true }) }, [])
  return createPortal(
    <div ref={ref} data-su-richtext-chrome="" className="su-richtext-block-menu" style={{ position: "fixed", left, top, zIndex: 50 }} tabIndex={-1} onKeyDown={onKeyDown}>
      <Menu role="menu" aria-label={label}>
        {items.map((item, index) => (
          <MenuItem key={item.key} role="menuitem" selected={index === active} onClick={() => { pick(index) }} onMouseEnter={() => { setActive(index) }}>
            {item.label}
          </MenuItem>
        ))}
      </Menu>
    </div>,
    portalRoot,
  )
}

/** A block's menu: move it, copy it, delete it, or turn it into another kind. */
function BlockMenu({ nodeKey, anchor, onClose }: { nodeKey: NodeKey; anchor: HTMLElement; onClose: () => void }): React.ReactElement {
  const [editor] = useLexicalComposerContext()
  const items = useMemo(() => blockMenuItems(editor, nodeKey), [editor, nodeKey])
  return <FloatingMenu nodeKey={nodeKey} anchor={anchor} label="Block actions" items={items} onClose={onClose} />
}

/** Shows a block's menu when the block toolbar or the formatting toolbar's Block button asks for it. */
export function BlockMenuPlugin({ anchor }: { anchor: HTMLElement }): React.ReactElement | null {
  const [editor] = useLexicalComposerContext()
  const [open, setOpen] = useState<NodeKey | null>(null)
  useEffect(() => editor.registerCommand(OPEN_BLOCK_MENU_COMMAND, (key) => { setOpen(key); return true }, COMMAND_PRIORITY_EDITOR), [editor])
  const close = useMemo(() => () => { setOpen(null) }, [])
  return open === null ? null : <BlockMenu key={open} nodeKey={open} anchor={anchor} onClose={close} />
}

/** A toolbar button that opens the menu for the block the caret is in, for keyboard users. */
export function BlockTool(): React.ReactElement {
  const [editor] = useLexicalComposerContext()
  const { ToolbarDivider, ToolButton } = useEditorParts()
  const open = (): void => {
    const key = editor.getEditorState().read(() => $selectedRootBlock()?.getKey())
    if (key !== undefined) editor.dispatchCommand(OPEN_BLOCK_MENU_COMMAND, key)
  }
  return (
    <>
      <ToolbarDivider />
      <ToolButton label="Block actions" onMouseDown={keepSelection} onClick={open}>⋮</ToolButton>
    </>
  )
}
