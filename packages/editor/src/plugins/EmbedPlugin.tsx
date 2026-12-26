import React, { useEffect, useState } from "react"
import { useLexicalComposerContext } from "@lexical/react/LexicalComposerContext"
import { $getSelection, $isNodeSelection, COMMAND_PRIORITY_EDITOR } from "lexical"
import { EMBED_PROVIDER_NAMES, embedProviderOf, type EmbedProvider } from "@supatype/types/lexical"
import { $insertBlockNode } from "../blocks.js"
import { OPEN_EMBED_DIALOG_COMMAND } from "../dialog-commands.js"
import { $createEmbedNode, $embedNodeByKey, $isEmbedNode } from "../nodes/EmbedNode.js"
import { useEditorParts } from "../parts.js"
import { orList } from "../words.js"
import { useSelectionValue } from "./caret.js"
import { keepSelection } from "./ToolbarPlugin.js"
import { TextFieldDialog } from "./TextFieldDialog.js"

/** The providers as a reader says them: "YouTube, Vimeo or CodeSandbox". */
function providerList(providers: readonly EmbedProvider[]): string {
  return orList(providers.map((provider) => EMBED_PROVIDER_NAMES[provider]))
}

/**
 * Asks for a link and an optional caption, and inserts the embed once the link is on a provider the
 * editor allows. A blank caption is left out.
 */
function InsertEmbedDialog({ providers, onClose }: { providers: readonly EmbedProvider[]; onClose: () => void }): React.ReactElement {
  const [editor] = useLexicalComposerContext()
  const { Dialog, TextInput, ActionButton, Notice } = useEditorParts()
  const [url, setUrl] = useState("")
  const [caption, setCaption] = useState("")
  const provider = embedProviderOf(url, providers)
  const insert = (): void => {
    if (provider === undefined) return
    editor.update(() => { $insertBlockNode($createEmbedNode({ url: url.trim(), provider, caption: caption.trim() })) })
    onClose()
  }
  return (
    <Dialog label="Embed a link" onClose={onClose}>
      <Notice>{`Paste a link to a page on ${providerList(providers)}.`}</Notice>
      <TextInput id="su-richtext-embed-url" aria-label="Link to embed" placeholder="https://www.youtube.com/watch?v=..." value={url} onChange={(event) => { setUrl(event.target.value) }} autoFocus />
      <TextInput id="su-richtext-embed-caption" aria-label="Caption" placeholder="Caption (optional)" value={caption} onChange={(event) => { setCaption(event.target.value) }} />
      <ActionButton variant="secondary" onClick={onClose}>Cancel</ActionButton>
      <ActionButton variant="primary" disabled={provider === undefined} onClick={insert}>Insert</ActionButton>
    </Dialog>
  )
}

/** Listens for the slash menu's Embed and shows the insert dialog. */
export function EmbedPlugin({ providers }: { providers: readonly EmbedProvider[] }): React.ReactElement | null {
  const [editor] = useLexicalComposerContext()
  const [open, setOpen] = useState(false)
  useEffect(() => editor.registerCommand(OPEN_EMBED_DIALOG_COMMAND, () => { setOpen(true); return true }, COMMAND_PRIORITY_EDITOR), [editor])
  return open ? <InsertEmbedDialog providers={providers} onClose={() => { setOpen(false) }} /> : null
}

interface SelectedEmbed { key: string; caption: string }

/** The embed selected on its own, with its caption, or null. */
const readSelectedEmbed = (): SelectedEmbed | null => {
  const selection = $getSelection()
  const nodes = $isNodeSelection(selection) ? selection.getNodes() : []
  const only = nodes.length === 1 ? nodes[0] : undefined
  return $isEmbedNode(only) ? { key: only.getKey(), caption: only.payload().caption ?? "" } : null
}

const sameEmbed = (a: SelectedEmbed | null, b: SelectedEmbed | null): boolean =>
  a === b || (a !== null && b !== null && a.key === b.key && a.caption === b.caption)

/** A toolbar button shown while an embed is selected, to set or clear its caption. */
export function EmbedTools(): React.ReactElement | null {
  const [editor] = useLexicalComposerContext()
  const { ToolbarDivider, ToolButton } = useEditorParts()
  const embed = useSelectionValue(readSelectedEmbed, sameEmbed)
  const [draft, setDraft] = useState<string | null>(null)
  if (embed === null) return null
  const save = (): void => {
    editor.update(() => { $embedNodeByKey(embed.key)?.setCaption(draft ?? "") })
    setDraft(null)
  }
  return (
    <>
      <ToolbarDivider />
      <ToolButton label="Caption" onMouseDown={keepSelection} onClick={() => { setDraft(embed.caption) }}>Caption</ToolButton>
      {draft !== null && (
        <TextFieldDialog
          label="Embed caption"
          inputId="su-richtext-embed-caption-edit"
          inputLabel="Caption"
          notice="Leave it blank to remove the caption."
          value={draft}
          onChange={setDraft}
          onSave={save}
          onClose={() => { setDraft(null) }}
        />
      )}
    </>
  )
}
