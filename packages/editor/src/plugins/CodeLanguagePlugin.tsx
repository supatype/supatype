import React, { useState } from "react"
import { useLexicalComposerContext } from "@lexical/react/LexicalComposerContext"
import { $getNodeByKey, type ElementNode, type NodeKey } from "lexical"
import { $isCodeNode } from "@lexical/code-core"
import { useEditorParts } from "../parts.js"
import { useAtCaret } from "./caret.js"
import { keepSelection } from "./ToolbarPlugin.js"

interface CodeBlockAtCaret {
  key: NodeKey
  language: string
}

const sameBlock = (a: CodeBlockAtCaret | null, b: CodeBlockAtCaret | null): boolean =>
  a === b || (a !== null && b !== null && a.key === b.key && a.language === b.language)

const readCodeBlock = (block: ElementNode | null): CodeBlockAtCaret | null =>
  $isCodeNode(block) ? { key: block.getKey(), language: block.getLanguage() ?? "" } : null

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
  const block = useAtCaret(readCodeBlock, sameBlock)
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
