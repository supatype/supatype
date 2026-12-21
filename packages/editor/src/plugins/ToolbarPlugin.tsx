import React from "react"
import { useLexicalComposerContext } from "@lexical/react/LexicalComposerContext"
import { $createParagraphNode, FORMAT_TEXT_COMMAND, type LexicalEditor, type TextFormatType } from "lexical"
import { $createHeadingNode } from "@lexical/rich-text"
import { INSERT_ORDERED_LIST_COMMAND, INSERT_UNORDERED_LIST_COMMAND } from "@lexical/list"
import { useEditorParts } from "../parts.js"
import { setSelectedBlocks } from "../blocks.js"

/** One toolbar button: what it is called, the glyph it shows, and what it does to the editor. */
export interface Tool {
  label: string
  glyph: string
  run: (editor: LexicalEditor) => void
}

const formatTool = (label: string, glyph: string, format: TextFormatType): Tool =>
  ({ label, glyph, run: (editor) => { editor.dispatchCommand(FORMAT_TEXT_COMMAND, format) } })

/** The toolbar's groups, in order; a divider stands between each. */
export const TOOL_GROUPS: readonly (readonly Tool[])[] = [
  [formatTool("Bold", "B", "bold"), formatTool("Italic", "I", "italic"), formatTool("Underline", "U", "underline"), formatTool("Strikethrough", "S", "strikethrough")],
  [
    { label: "Heading 1", glyph: "H1", run: (editor) => { setSelectedBlocks(editor, () => $createHeadingNode("h1")) } },
    { label: "Heading 2", glyph: "H2", run: (editor) => { setSelectedBlocks(editor, () => $createHeadingNode("h2")) } },
    { label: "Heading 3", glyph: "H3", run: (editor) => { setSelectedBlocks(editor, () => $createHeadingNode("h3")) } },
    { label: "Paragraph", glyph: "¶", run: (editor) => { setSelectedBlocks(editor, () => $createParagraphNode()) } },
  ],
  [
    { label: "Bullet list", glyph: "•", run: (editor) => { editor.dispatchCommand(INSERT_UNORDERED_LIST_COMMAND, undefined) } },
    { label: "Numbered list", glyph: "1.", run: (editor) => { editor.dispatchCommand(INSERT_ORDERED_LIST_COMMAND, undefined) } },
  ],
]

/** Keeps the selection in the text when a toolbar button is pressed. */
const keepSelection = (event: React.MouseEvent<HTMLButtonElement>): void => { event.preventDefault() }

export function ToolbarPlugin({ groups }: { groups: readonly (readonly Tool[])[] }): React.ReactElement {
  const [editor] = useLexicalComposerContext()
  const { Toolbar, ToolbarDivider, ToolButton } = useEditorParts()
  return (
    <Toolbar aria-label="Formatting">
      {groups.map((group, i) => (
        <React.Fragment key={group[0]?.label ?? i}>
          {i > 0 && <ToolbarDivider />}
          {group.map((tool) => (
            <ToolButton key={tool.label} label={tool.label} onMouseDown={keepSelection} onClick={() => { tool.run(editor) }}>{tool.glyph}</ToolButton>
          ))}
        </React.Fragment>
      ))}
    </Toolbar>
  )
}
