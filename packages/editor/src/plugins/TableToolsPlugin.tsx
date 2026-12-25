import React from "react"
import { useLexicalComposerContext } from "@lexical/react/LexicalComposerContext"
import type { ElementNode } from "lexical"
import {
  $deleteTableColumnAtSelection,
  $deleteTableRowAtSelection,
  $insertTableColumnAtSelection,
  $insertTableRowAtSelection,
  $findTableNode,
} from "@lexical/table"
import { useEditorParts } from "../parts.js"
import { useAtCaret } from "./caret.js"
import { keepSelection } from "./ToolbarPlugin.js"

/** What the table tools do to the row or column the caret is in. */
const TABLE_ACTIONS: readonly { label: string; glyph: string; run: () => void }[] = [
  { label: "Add row below", glyph: "+ Row", run: () => { $insertTableRowAtSelection(true) } },
  { label: "Add column right", glyph: "+ Col", run: () => { $insertTableColumnAtSelection(true) } },
  { label: "Delete row", glyph: "− Row", run: () => { $deleteTableRowAtSelection() } },
  { label: "Delete column", glyph: "− Col", run: () => { $deleteTableColumnAtSelection() } },
]

const inTable = (block: ElementNode | null): boolean => block !== null && $findTableNode(block) !== null
const same = (a: boolean, b: boolean): boolean => a === b

/** Toolbar buttons shown while the caret is in a table: add and delete rows and columns. */
export function TableTools(): React.ReactElement | null {
  const [editor] = useLexicalComposerContext()
  const { ToolbarDivider, ToolButton } = useEditorParts()
  if (!useAtCaret(inTable, same)) return null
  return (
    <>
      <ToolbarDivider />
      {TABLE_ACTIONS.map((action) => (
        <ToolButton key={action.label} label={action.label} onMouseDown={keepSelection} onClick={() => { editor.update(action.run) }}>
          {action.glyph}
        </ToolButton>
      ))}
    </>
  )
}
