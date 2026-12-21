import React, { useEffect, useState } from "react"
import { useLexicalComposerContext } from "@lexical/react/LexicalComposerContext"
import { $getNodeByKey, $getSelection, $isRangeSelection, $isRootNode, type NodeKey } from "lexical"
import { $isCodeNode, type CodeNode } from "@lexical/code-core"
import { useEditorParts } from "../parts.js"

/** The code block the caret is in, or null. */
function $codeBlockAtSelection(): CodeNode | null {
  const selection = $getSelection()
  if (!$isRangeSelection(selection)) return null
  const anchor = selection.anchor.getNode()
  const block = $isRootNode(anchor) ? null : anchor.getTopLevelElement()
  return $isCodeNode(block) ? block : null
}

interface CodeBlockAtCaret {
  key: NodeKey
  language: string
}

const sameBlock = (a: CodeBlockAtCaret | null, b: CodeBlockAtCaret | null): boolean =>
  a === b || (a !== null && b !== null && a.key === b.key && a.language === b.language)

/** The code block the caret is in, kept up to date as the selection and the document change. */
function useCodeBlockAtCaret(): CodeBlockAtCaret | null {
  const [editor] = useLexicalComposerContext()
  const [block, setBlock] = useState<CodeBlockAtCaret | null>(null)
  useEffect(() => editor.registerUpdateListener(({ editorState }) => {
    const next = editorState.read(() => {
      const code = $codeBlockAtSelection()
      return code === null ? null : { key: code.getKey(), language: code.getLanguage() ?? "" }
    })
    setBlock((current) => (sameBlock(current, next) ? current : next))
  }), [editor])
  return block
}

/** Keeps the selection in the text when the toolbar button is pressed. */
const keepSelection = (event: React.MouseEvent<HTMLButtonElement>): void => { event.preventDefault() }

interface CodeLanguageDialogProps {
  language: string
  onChange: (language: string) => void
  onSave: () => void
  onClose: () => void
}

/** The dialog that changes a code block's language. */
function CodeLanguageDialog({ language, onChange, onSave, onClose }: CodeLanguageDialogProps): React.ReactElement {
  const { Dialog, TextInput, ActionButton } = useEditorParts()
  return (
    <Dialog label="Code language" onClose={onClose}>
      <TextInput
        id="su-richtext-code-language"
        aria-label="Language"
        placeholder="typescript"
        value={language}
        onChange={(event) => { onChange(event.target.value) }}
        autoFocus
      />
      <ActionButton variant="secondary" onClick={onClose}>Cancel</ActionButton>
      <ActionButton variant="primary" onClick={onSave}>Save</ActionButton>
    </Dialog>
  )
}

/**
 * A toolbar button shown while the caret is in a code block. It names the block's language and
 * opens a dialog to change it. The language is saved on the node's `language` field, which the
 * renderers print as a `language-*` class for a highlighter to pick up.
 */
export function CodeLanguageTool(): React.ReactElement | null {
  const [editor] = useLexicalComposerContext()
  const { ToolbarDivider, ToolButton } = useEditorParts()
  const block = useCodeBlockAtCaret()
  const [draft, setDraft] = useState<string | null>(null)
  if (block === null) return null

  const save = (language: string): void => {
    const trimmed = language.trim()
    editor.update(() => {
      const node = $getNodeByKey(block.key)
      if ($isCodeNode(node)) node.setLanguage(trimmed === "" ? null : trimmed)
    })
    setDraft(null)
  }

  return (
    <>
      <ToolbarDivider />
      <ToolButton label="Code language" onMouseDown={keepSelection} onClick={() => { setDraft(block.language) }}>
        {block.language === "" ? "Plain text" : block.language}
      </ToolButton>
      {draft !== null && (
        <CodeLanguageDialog language={draft} onChange={setDraft} onSave={() => { save(draft) }} onClose={() => { setDraft(null) }} />
      )}
    </>
  )
}
