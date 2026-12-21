import React from "react"
import { useLexicalComposerContext } from "@lexical/react/LexicalComposerContext"
import { FORMAT_TEXT_COMMAND, type LexicalEditor, type TextFormatType } from "lexical"
import { useEditorParts } from "../parts.js"
import { BULLET_LIST_COMMAND, HEADING_COMMANDS, NUMBERED_LIST_COMMAND, PARAGRAPH_COMMAND } from "../commands.js"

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
  [...HEADING_COMMANDS, PARAGRAPH_COMMAND],
  [BULLET_LIST_COMMAND, NUMBERED_LIST_COMMAND],
]

/** Keeps the selection in the text when a toolbar button is pressed. */
export const keepSelection = (event: React.MouseEvent<HTMLButtonElement>): void => { event.preventDefault() }

/** The toolbar: `groups` of buttons, then `children`, the tools that come and go with the caret. */
export function ToolbarPlugin({ groups, children }: { groups: readonly (readonly Tool[])[]; children?: React.ReactNode }): React.ReactElement {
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
      {children}
    </Toolbar>
  )
}
