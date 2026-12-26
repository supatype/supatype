import React, { useCallback, useEffect, useMemo, useState } from "react"
import { useLexicalComposerContext } from "@lexical/react/LexicalComposerContext"
import { $createParagraphNode, $getNodeByKey, $getRoot, $isParagraphNode, COMMAND_PRIORITY_EDITOR, type LexicalEditor, type NodeKey } from "lexical"
import { $selectedRootBlock } from "../block-actions.js"
import { BLOCKS_GROUP, type EditorCommand } from "../commands.js"
import { OPEN_INSERT_MENU_COMMAND, type InsertMenuRequest } from "../dialog-commands.js"
import { useEditorParts } from "../parts.js"
import { FloatingMenu, type BlockMenuItem } from "./BlockMenuPlugin.js"
import { keepSelection } from "./ToolbarPlugin.js"
import { requestInsert, useInsertRequest } from "./insert-request.js"

/**
 * Puts the caret on an empty line after the block with `key`, so what is picked goes there. An empty
 * paragraph is used as it is, so pressing plus beside a blank line does not add another.
 */
function $caretAfter(key: NodeKey): void {
  const node = $getNodeByKey(key)
  if (node === null) return
  if ($isParagraphNode(node) && node.getTextContentSize() === 0) { node.selectStart(); return }
  node.insertAfter($createParagraphNode()).selectStart()
}

/** A command as a menu entry, run where the request said: at the caret, or on a new line after its block. */
function insertItem(command: EditorCommand, place: InsertMenuRequest["place"]): BlockMenuItem {
  return {
    key: command.key,
    label: command.label,
    run: (editor: LexicalEditor, key: NodeKey) => {
      if (place === "after") editor.update(() => { $caretAfter(key) }, { discrete: true })
      command.run(editor)
    },
  }
}

/** Shows the insert menu when the toolbar or a block's plus button asks for it, with `commands` to pick from. */
export function InsertMenuPlugin({ anchor, commands }: { anchor: HTMLElement; commands: readonly EditorCommand[] }): React.ReactElement | null {
  const [editor] = useLexicalComposerContext()
  const [request, setRequest] = useState<InsertMenuRequest | null>(null)
  const host = useInsertRequest()
  useEffect(() => editor.registerCommand(OPEN_INSERT_MENU_COMMAND, (next) => {
    if (host === undefined) setRequest(next)
    else requestInsert(editor, next, host)
    return true
  }, COMMAND_PRIORITY_EDITOR), [editor, host])
  const close = useCallback(() => { setRequest(null) }, [])
  const items = useMemo(() => {
    if (request === null) return []
    const offered = request.group === undefined ? commands : commands.filter((command) => command.group === request.group)
    return offered.map((command) => insertItem(command, request.place))
  }, [commands, request])
  if (request === null || items.length === 0) return null
  return <FloatingMenu key={request.key} nodeKey={request.key} anchor={anchor} label="Insert" items={items} onClose={close} below={request.from} />
}

/**
 * Where the toolbar's Insert block button puts the pick: at the caret, or after the last line when
 * the editor has not been clicked into yet. Null only for a document with no lines at all.
 */
function $toolbarRequest(): InsertMenuRequest | null {
  const selected = $selectedRootBlock()
  if (selected !== null) return { key: selected.getKey(), place: "caret", group: BLOCKS_GROUP }
  const last = $getRoot().getLastChild()
  return last === null ? null : { key: last.getKey(), place: "after", group: BLOCKS_GROUP }
}

/** A toolbar button that lists the editor's block kinds and inserts the one picked. */
export function InsertBlockTool(): React.ReactElement {
  const [editor] = useLexicalComposerContext()
  const { ToolbarDivider, ToolButton } = useEditorParts()
  const open = (): void => {
    const request = editor.getEditorState().read($toolbarRequest)
    if (request !== null) editor.dispatchCommand(OPEN_INSERT_MENU_COMMAND, request)
  }
  return (
    <>
      <ToolbarDivider />
      <ToolButton label="Insert block" onMouseDown={keepSelection} onClick={open}>+ Block</ToolButton>
    </>
  )
}
