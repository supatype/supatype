import React, { useEffect, useRef, useState } from "react"
import { useLexicalComposerContext } from "@lexical/react/LexicalComposerContext"
import {
  $createParagraphNode,
  $getRoot,
  $getSelection,
  $insertNodes,
  $isElementNode,
  $isNodeSelection,
  COMMAND_PRIORITY_EDITOR,
  type LexicalEditor,
  type NodeKey,
} from "lexical"
import { OPEN_IMAGE_DIALOG_COMMAND } from "../image-command.js"
import { useEditorParts } from "../parts.js"
import { isSafeImageSrc, measureImage, type EditorImageAsset, type EditorImages } from "../images.js"
import { $createImageNode, $imageNodeByKey, $isImageNode, type ImagePayload } from "../nodes/ImageNode.js"
import { useSelectionValue } from "./caret.js"
import { keepSelection } from "./ToolbarPlugin.js"
import { TextFieldDialog } from "./TextFieldDialog.js"

/**
 * Puts the image where the caret is, or at the end when the editor has no selection, and the caret
 * in the line after it, adding one when the image is last so there is somewhere to keep writing.
 * Returns the new node's key.
 */
function insertImage(editor: LexicalEditor, payload: ImagePayload): NodeKey {
  let key = ""
  editor.update(() => {
    const node = $createImageNode(payload)
    if ($getSelection() === null) $getRoot().append(node)
    else $insertNodes([node])
    const next = node.getNextSibling() ?? node.insertAfter($createParagraphNode())
    if ($isElementNode(next)) next.selectStart()
    key = node.getKey()
  }, { discrete: true })
  return key
}

/**
 * Inserts the image at once, then, when the asset did not say how big it is, measures it and saves
 * its size. The size is an edit of its own: a history-merge update would be one the editor's
 * change listener skips, and the form would never hear of it.
 */
function insertMeasuredImage(editor: LexicalEditor, asset: EditorImageAsset, altText: string): void {
  const key = insertImage(editor, { ...asset, altText })
  if (asset.width !== undefined && asset.height !== undefined) return
  void measureImage(asset.src).then((size) => {
    if (size === undefined) return
    editor.update(() => { $imageNodeByKey(key)?.setSize(size.width, size.height) })
  })
}

/** The stored image the dialog has, or why it has none: an upload in flight or refused. */
type Chosen = { kind: "none" } | { kind: "uploading" } | { kind: "failed"; message: string } | { kind: "asset"; asset: EditorImageAsset }

/** Choosing the image: an upload from this device, or one picked from storage. */
function useImageChoice(images: EditorImages): { chosen: Chosen; upload: (file: File) => void; pick: (asset: EditorImageAsset) => void } {
  const [chosen, setChosen] = useState<Chosen>({ kind: "none" })
  const accept = (asset: EditorImageAsset): void => {
    setChosen(isSafeImageSrc(asset.src) ? { kind: "asset", asset } : { kind: "failed", message: "That image's address is not one a page can load." })
  }
  const upload = (file: File): void => {
    if (images.upload === undefined) return
    setChosen({ kind: "uploading" })
    images.upload(file).then(accept, (error: unknown) => {
      setChosen({ kind: "failed", message: error instanceof Error ? error.message : "The upload was refused." })
    })
  }
  return { chosen, upload, pick: accept }
}

/** The words for where the dialog stands. */
function choiceNote(chosen: Chosen): string {
  if (chosen.kind === "uploading") return "Uploading…"
  if (chosen.kind === "failed") return chosen.message
  if (chosen.kind === "asset") return `Image: ${chosen.asset.path}`
  return "Upload an image or choose one already stored."
}

/** The dialog's source buttons: upload one, or open the picker. */
function ImageSources({ images, onFile, onBrowse }: { images: EditorImages; onFile: (file: File) => void; onBrowse: () => void }): React.ReactElement {
  const { ActionButton } = useEditorParts()
  const fileRef = useRef<HTMLInputElement>(null)
  return (
    <>
      {images.upload !== undefined && (
        <ActionButton variant="secondary" onClick={() => fileRef.current?.click()}>Upload an image</ActionButton>
      )}
      {images.Picker !== undefined && <ActionButton variant="secondary" onClick={onBrowse}>Choose a stored image</ActionButton>}
      <input
        ref={fileRef}
        type="file"
        accept="image/*"
        hidden
        aria-label="Image file"
        onChange={(event) => { const file = event.target.files?.[0]; if (file) onFile(file) }}
      />
    </>
  )
}

/** Inserts an image: choose it, give it alt text, insert. Alt text is required. */
function InsertImageDialog({ images, onClose }: { images: EditorImages; onClose: () => void }): React.ReactElement {
  const [editor] = useLexicalComposerContext()
  const { Dialog, TextInput, ActionButton, Notice } = useEditorParts()
  const { chosen, upload, pick } = useImageChoice(images)
  const [altText, setAltText] = useState("")
  const [browsing, setBrowsing] = useState(false)
  const Picker = images.Picker
  if (browsing && Picker !== undefined) return <Picker onPick={(asset) => { pick(asset); setBrowsing(false) }} onClose={() => { setBrowsing(false) }} />
  const ready = chosen.kind === "asset" && altText.trim() !== ""
  const insert = (): void => {
    if (chosen.kind !== "asset") return
    insertMeasuredImage(editor, chosen.asset, altText.trim())
    onClose()
  }
  return (
    <Dialog label="Insert an image" onClose={onClose}>
      <ImageSources images={images} onFile={upload} onBrowse={() => { setBrowsing(true) }} />
      <Notice>{choiceNote(chosen)}</Notice>
      <TextInput id="su-richtext-image-alt" aria-label="Alt text" placeholder="What the image shows" value={altText} onChange={(event) => { setAltText(event.target.value) }} />
      <ActionButton variant="secondary" onClick={onClose}>Cancel</ActionButton>
      <ActionButton variant="primary" disabled={!ready} onClick={insert}>Insert</ActionButton>
    </Dialog>
  )
}

/** Listens for the slash menu's Image and shows the insert dialog. */
export function ImagePlugin({ images }: { images: EditorImages }): React.ReactElement | null {
  const [editor] = useLexicalComposerContext()
  const [open, setOpen] = useState(false)
  useEffect(() => editor.registerCommand(OPEN_IMAGE_DIALOG_COMMAND, () => { setOpen(true); return true }, COMMAND_PRIORITY_EDITOR), [editor])
  return open ? <InsertImageDialog images={images} onClose={() => { setOpen(false) }} /> : null
}

/** The image selected on its own, with its alt text, or null. */
const readSelectedImage = (): { key: string; altText: string } | null => {
  const selection = $getSelection()
  const nodes = $isNodeSelection(selection) ? selection.getNodes() : []
  const only = nodes.length === 1 ? nodes[0] : undefined
  return $isImageNode(only) ? { key: only.getKey(), altText: only.getAltText() } : null
}

const sameImage = (a: { key: string; altText: string } | null, b: { key: string; altText: string } | null): boolean =>
  a === b || (a !== null && b !== null && a.key === b.key && a.altText === b.altText)

/** A toolbar button shown while an image is selected, to change its alt text. */
export function ImageTools(): React.ReactElement | null {
  const [editor] = useLexicalComposerContext()
  const { ToolbarDivider, ToolButton } = useEditorParts()
  const image = useSelectionValue(readSelectedImage, sameImage)
  const [draft, setDraft] = useState<string | null>(null)
  if (image === null) return null
  const save = (): void => {
    const altText = (draft ?? "").trim()
    if (altText === "") return
    editor.update(() => { $imageNodeByKey(image.key)?.setAltText(altText) })
    setDraft(null)
  }
  return (
    <>
      <ToolbarDivider />
      <ToolButton label="Alt text" onMouseDown={keepSelection} onClick={() => { setDraft(image.altText) }}>Alt</ToolButton>
      {draft !== null && (
        <TextFieldDialog
          label="Alt text"
          inputId="su-richtext-image-alt-edit"
          inputLabel="Alt text"
          value={draft}
          onChange={setDraft}
          onSave={save}
          onClose={() => { setDraft(null) }}
          canSave={draft.trim() !== ""}
        />
      )}
    </>
  )
}
