import React, { useState } from "react"
import { useLexicalComposerContext } from "@lexical/react/LexicalComposerContext"
import { $getNodeByKey, type ElementNode, type NodeKey } from "lexical"
import { $isCodeNode } from "@lexical/code-core"
import { useEditorParts } from "../parts.js"
import { useAtCaret } from "./caret.js"
import { keepSelection } from "./ToolbarPlugin.js"
import { TextFieldDialog } from "./TextFieldDialog.js"

interface CodeBlockAtCaret {
  key: NodeKey
  language: string
}

const sameBlock = (a: CodeBlockAtCaret | null, b: CodeBlockAtCaret | null): boolean =>
  a === b || (a !== null && b !== null && a.key === b.key && a.language === b.language)

const readCodeBlock = (block: ElementNode | null): CodeBlockAtCaret | null =>
  $isCodeNode(block) ? { key: block.getKey(), language: block.getLanguage() ?? "" } : null

/** Sets the language of the code block with `key`; an empty one makes it plain text. */
function $setCodeLanguage(key: NodeKey, language: string): void {
  const node = $getNodeByKey(key)
  const trimmed = language.trim()
  if ($isCodeNode(node)) node.setLanguage(trimmed === "" ? null : trimmed)
}

/**
 * A toolbar button shown while the caret is in a code block. It names the block's language and
 * opens a dialog to change it. The language is saved on the node's `language` field, which the
 * renderers print as a `language-*` class for a highlighter to pick up.
 */
export function CodeLanguageTool(): React.ReactElement | null {
  const block = useAtCaret(readCodeBlock, sameBlock)
  return block === null ? null : <CodeLanguageControls block={block} />
}

/** The language button and its dialog for the code block at the caret. */
function CodeLanguageControls({ block }: { block: CodeBlockAtCaret }): React.ReactElement {
  const [editor] = useLexicalComposerContext()
  const { ToolbarDivider, ToolButton } = useEditorParts()
  const [draft, setDraft] = useState<string | null>(null)

  const save = (language: string): void => {
    editor.update(() => { $setCodeLanguage(block.key, language) })
    setDraft(null)
  }

  return (
    <>
      <ToolbarDivider />
      <ToolButton label="Code language" onMouseDown={keepSelection} onClick={() => { setDraft(block.language) }}>
        {block.language === "" ? "Plain text" : block.language}
      </ToolButton>
      {draft !== null && (
        <TextFieldDialog
          label="Code language"
          inputId="su-richtext-code-language"
          inputLabel="Language"
          placeholder="typescript"
          value={draft}
          onChange={setDraft}
          onSave={() => { save(draft) }}
          onClose={() => { setDraft(null) }}
        />
      )}
    </>
  )
}
