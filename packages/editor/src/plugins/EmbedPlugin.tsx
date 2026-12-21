import React, { useEffect, useState } from "react"
import { useLexicalComposerContext } from "@lexical/react/LexicalComposerContext"
import { COMMAND_PRIORITY_EDITOR } from "lexical"
import { EMBED_PROVIDER_NAMES, embedProviderOf, type EmbedProvider } from "@supatype/types/lexical"
import { $insertBlockNode } from "../blocks.js"
import { OPEN_EMBED_DIALOG_COMMAND } from "../dialog-commands.js"
import { $createEmbedNode } from "../nodes/EmbedNode.js"
import { TextFieldDialog } from "./TextFieldDialog.js"

/** The providers as a reader says them: "YouTube, Vimeo or CodeSandbox". */
function providerList(providers: readonly EmbedProvider[]): string {
  const names = providers.map((provider) => EMBED_PROVIDER_NAMES[provider])
  return names.length < 2 ? names.join("") : `${names.slice(0, -1).join(", ")} or ${names[names.length - 1] ?? ""}`
}

/** Asks for a link and inserts it as an embed, once the link is on a provider the editor allows. */
function InsertEmbedDialog({ providers, onClose }: { providers: readonly EmbedProvider[]; onClose: () => void }): React.ReactElement {
  const [editor] = useLexicalComposerContext()
  const [url, setUrl] = useState("")
  const provider = embedProviderOf(url, providers)
  const insert = (): void => {
    if (provider === undefined) return
    editor.update(() => { $insertBlockNode($createEmbedNode({ url: url.trim(), provider })) })
    onClose()
  }
  return (
    <TextFieldDialog
      label="Embed a link"
      inputId="su-richtext-embed-url"
      inputLabel="Link to embed"
      placeholder="https://www.youtube.com/watch?v=..."
      value={url}
      onChange={setUrl}
      onSave={insert}
      onClose={onClose}
      canSave={provider !== undefined}
      saveLabel="Insert"
      notice={`Paste a link to a page on ${providerList(providers)}.`}
    />
  )
}

/** Listens for the slash menu's Embed and shows the insert dialog. */
export function EmbedPlugin({ providers }: { providers: readonly EmbedProvider[] }): React.ReactElement | null {
  const [editor] = useLexicalComposerContext()
  const [open, setOpen] = useState(false)
  useEffect(() => editor.registerCommand(OPEN_EMBED_DIALOG_COMMAND, () => { setOpen(true); return true }, COMMAND_PRIORITY_EDITOR), [editor])
  return open ? <InsertEmbedDialog providers={providers} onClose={() => { setOpen(false) }} /> : null
}
