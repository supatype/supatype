import React, { useEffect, useState } from "react"
import { useLexicalComposerContext } from "@lexical/react/LexicalComposerContext"
import { $isLinkNode, TOGGLE_LINK_COMMAND } from "@lexical/link"
import { $getSelection, $isRangeSelection, COMMAND_PRIORITY_EDITOR, FORMAT_TEXT_COMMAND, type LexicalEditor, type NodeKey, type TextFormatType } from "lexical"
import { OPEN_LINK_DIALOG_COMMAND } from "../dialog-commands.js"
import { useEditorParts } from "../parts.js"
import { FloatingMenu, type BlockMenuItem } from "./BlockMenuPlugin.js"
import { TextFieldDialog } from "./TextFieldDialog.js"
import { keepSelection } from "./ToolbarPlugin.js"

const format = (editor: LexicalEditor, type: TextFormatType): void => { editor.dispatchCommand(FORMAT_TEXT_COMMAND, type) }

/** The formats the "more" menu holds: those the floating bar has no button of its own for. */
const MORE_FORMATS: readonly BlockMenuItem[] = [
  { key: "underline", label: "Underline", run: (editor) => { format(editor, "underline") } },
  { key: "strikethrough", label: "Strikethrough", run: (editor) => { format(editor, "strikethrough") } },
  { key: "code", label: "Inline code", run: (editor) => { format(editor, "code") } },
]

/** The address of the link the selection is in, or an empty string. */
function $linkAtSelection(): string {
  const selection = $getSelection()
  if (!$isRangeSelection(selection)) return ""
  const parent = selection.anchor.getNode().getParent()
  return $isLinkNode(parent) ? parent.getURL() : ""
}

/**
 * The dialog that sets a link on the selected text, or clears it when left empty. Mounted with the
 * editor rather than in the floating bar, which goes when focus moves into the dialog.
 */
export function LinkDialogPlugin(): React.ReactElement | null {
  const [editor] = useLexicalComposerContext()
  const [draft, setDraft] = useState<string | null>(null)
  useEffect(() => editor.registerCommand(OPEN_LINK_DIALOG_COMMAND, () => {
    setDraft(editor.getEditorState().read($linkAtSelection))
    return true
  }, COMMAND_PRIORITY_EDITOR), [editor])
  if (draft === null) return null
  const close = (): void => { setDraft(null); editor.focus() }
  const save = (): void => {
    const url = draft.trim()
    editor.dispatchCommand(TOGGLE_LINK_COMMAND, url === "" ? null : url)
    close()
  }
  return (
    <TextFieldDialog
      label="Link"
      inputId="su-richtext-link"
      inputLabel="Link address"
      placeholder="https://"
      notice="Leave it blank to remove the link."
      value={draft}
      onChange={setDraft}
      onSave={save}
      onClose={close}
    />
  )
}

/**
 * Bold, Italic, Link and a menu of the other formats, as the floating block bar shows them for a
 * text block. A press keeps the selection in the text.
 */
export function TextFormatTools({ nodeKey, anchor }: { nodeKey: NodeKey; anchor: HTMLElement }): React.ReactElement {
  const [editor] = useLexicalComposerContext()
  const { ToolButton } = useEditorParts()
  const [more, setMore] = useState(false)
  return (
    <>
      <ToolButton label="Bold" onMouseDown={keepSelection} onClick={() => { format(editor, "bold") }}><strong>B</strong></ToolButton>
      <ToolButton label="Italic" onMouseDown={keepSelection} onClick={() => { format(editor, "italic") }}><em>I</em></ToolButton>
      <ToolButton label="Link" onMouseDown={keepSelection} onClick={() => { editor.dispatchCommand(OPEN_LINK_DIALOG_COMMAND, undefined) }}>Link</ToolButton>
      <ToolButton label="More text formatting" onMouseDown={keepSelection} onClick={() => { setMore(true) }}>Aa</ToolButton>
      {more && <FloatingMenu nodeKey={nodeKey} anchor={anchor} label="More text formatting" items={MORE_FORMATS} onClose={() => { setMore(false) }} />}
    </>
  )
}
