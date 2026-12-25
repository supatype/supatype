import React, { useEffect, useRef, useState } from "react"
import { useLexicalComposerContext } from "@lexical/react/LexicalComposerContext"
import {
  $getSelection,
  $isNodeSelection,
  COMMAND_PRIORITY_EDITOR,
  type LexicalEditor,
  type NodeKey,
} from "lexical"
import { $insertBlockNode } from "../blocks.js"
import { OPEN_IMAGE_DIALOG_COMMAND } from "../dialog-commands.js"
import { useEditorParts } from "../parts.js"
import { linkedImageSrc } from "@supatype/types/lexical"
import { isSafeImageSrc, measureImage, type EditorImageAsset, type EditorImages } from "../images.js"
import { orList } from "../words.js"
import { $createImageNode, $imageNodeByKey, $isImageNode, type ImagePayload } from "../nodes/ImageNode.js"
import { useSelectionValue } from "./caret.js"
import { keepSelection } from "./ToolbarPlugin.js"
import { TextFieldDialog } from "./TextFieldDialog.js"

/** Inserts the image as a block, at once, and returns the new node's key. */
function insertImage(editor: LexicalEditor, payload: ImagePayload): NodeKey {
  let key = ""
  editor.update(() => {
    const node = $createImageNode(payload)
    $insertBlockNode(node)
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

/** Where the dialog's images may come from: storage, and the other sites an image may be linked from. */
interface ImageOrigins {
  images: EditorImages | undefined
  hosts: readonly string[]
}

/** A linked image as the dialog holds it: an address and no storage object. */
function linkedChoice(url: string, hosts: readonly string[]): Chosen {
  if (url.trim() === "") return { kind: "none" }
  const src = linkedImageSrc(url, hosts)
  return src === undefined
    ? { kind: "failed", message: `Link an https image on ${orList(hosts)}.` }
    : { kind: "asset", asset: { src, bucket: "", path: "" } }
}

/** The dialog's choice. Each choice takes a turn, so an upload that finishes after a later one is ignored. */
interface ChoiceTurns {
  chosen: Chosen
  /** Makes `next` the choice and returns its turn. `fromLink` marks a choice the link box made. */
  choose: (next: Chosen, fromLink: boolean) => number
  isLatest: (turn: number) => boolean
  byLink: () => boolean
}

function useChoiceTurns(): ChoiceTurns {
  const [chosen, setChosen] = useState<Chosen>({ kind: "none" })
  const turn = useRef(0)
  const fromLinkBox = useRef(false)
  const choose = (next: Chosen, fromLink: boolean): number => {
    turn.current += 1
    fromLinkBox.current = fromLink
    setChosen(next)
    return turn.current
  }
  return { chosen, choose, isLatest: (mine) => turn.current === mine, byLink: () => fromLinkBox.current }
}

/**
 * The link box's part: a link replaces the choice, and emptying the box puts back the stored image
 * chosen before it was typed in.
 */
function useLinkChoice({ chosen, choose, byLink }: ChoiceTurns, hosts: readonly string[]): (url: string) => void {
  const beforeLink = useRef<Chosen>({ kind: "none" })
  return (url) => {
    if (url.trim() === "") {
      if (byLink()) choose(beforeLink.current, false)
      return
    }
    if (!byLink()) beforeLink.current = chosen.kind === "asset" ? chosen : { kind: "none" }
    choose(linkedChoice(url, hosts), true)
  }
}

/** Choosing the image: an upload from this device, one picked from storage, or a link. */
function useImageChoice({ images, hosts }: ImageOrigins): {
  chosen: Chosen
  upload: (file: File) => void
  pick: (asset: EditorImageAsset) => void
  link: (url: string) => void
} {
  const turns = useChoiceTurns()
  const { choose, isLatest } = turns
  const accept = (asset: EditorImageAsset): void => {
    choose(isSafeImageSrc(asset.src) ? { kind: "asset", asset } : { kind: "failed", message: "That image's address is not one a page can load." }, false)
  }
  const upload = (file: File): void => {
    if (images?.upload === undefined) return
    const mine = choose({ kind: "uploading" }, false)
    images.upload(file).then((asset) => { if (isLatest(mine)) accept(asset) }, (error: unknown) => {
      if (isLatest(mine)) choose({ kind: "failed", message: error instanceof Error ? error.message : "The upload was refused." }, false)
    })
  }
  return { chosen: turns.chosen, upload, pick: accept, link: useLinkChoice(turns, hosts) }
}

/** What the dialog offers, as a sentence: "Upload an image or choose one already stored." */
function offerNote({ images, hosts }: ImageOrigins): string {
  const offers = [
    ...(images?.upload !== undefined ? ["upload an image"] : []),
    ...(images?.Picker !== undefined ? ["choose one already stored"] : []),
    ...(hosts.length > 0 ? [`paste a link to one on ${orList(hosts)}`] : []),
  ]
  const sentence = orList(offers)
  return `${sentence.charAt(0).toUpperCase()}${sentence.slice(1)}.`
}

/** The words for where the dialog stands. */
function choiceNote(chosen: Chosen, origins: ImageOrigins): string {
  if (chosen.kind === "uploading") return "Uploading…"
  if (chosen.kind === "failed") return chosen.message
  if (chosen.kind === "asset") return `Image: ${chosen.asset.path !== "" ? chosen.asset.path : chosen.asset.src}`
  return offerNote(origins)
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
        onChange={(event) => {
          const file = event.target.files?.[0]
          // Cleared, so choosing the same file again after a refused upload tries it again.
          event.target.value = ""
          if (file) onFile(file)
        }}
      />
    </>
  )
}

/** The box an image link is pasted into, shown when some site is approved. */
function ImageLink({ hosts, onLink }: { hosts: readonly string[]; onLink: (url: string) => void }): React.ReactElement | null {
  const { TextInput } = useEditorParts()
  const [url, setUrl] = useState("")
  if (hosts.length === 0) return null
  const change = (next: string): void => { setUrl(next); onLink(next) }
  return <TextInput id="su-richtext-image-link" aria-label="Image link" placeholder={`https://${hosts[0] ?? ""}/...`} value={url} onChange={(event) => { change(event.target.value) }} />
}

/** Inserts an image: choose it, give it alt text, insert. Alt text is required. */
function InsertImageDialog({ origins, onClose }: { origins: ImageOrigins; onClose: () => void }): React.ReactElement {
  const [editor] = useLexicalComposerContext()
  const { Dialog, TextInput, ActionButton, Notice } = useEditorParts()
  const { chosen, upload, pick, link } = useImageChoice(origins)
  const [altText, setAltText] = useState("")
  const [browsing, setBrowsing] = useState(false)
  const { images } = origins
  const Picker = images?.Picker
  if (browsing && Picker !== undefined) return <Picker onPick={(asset) => { pick(asset); setBrowsing(false) }} onClose={() => { setBrowsing(false) }} />
  const ready = chosen.kind === "asset" && altText.trim() !== ""
  const insert = (): void => {
    if (chosen.kind !== "asset") return
    insertMeasuredImage(editor, chosen.asset, altText.trim())
    onClose()
  }
  return (
    <Dialog label="Insert an image" onClose={onClose}>
      {images !== undefined && <ImageSources images={images} onFile={upload} onBrowse={() => { setBrowsing(true) }} />}
      <ImageLink hosts={origins.hosts} onLink={link} />
      <Notice>{choiceNote(chosen, origins)}</Notice>
      <TextInput id="su-richtext-image-alt" aria-label="Alt text" placeholder="What the image shows" value={altText} onChange={(event) => { setAltText(event.target.value) }} />
      <ActionButton variant="secondary" onClick={onClose}>Cancel</ActionButton>
      <ActionButton variant="primary" disabled={!ready} onClick={insert}>Insert</ActionButton>
    </Dialog>
  )
}

/** Listens for the slash menu's Image and shows the insert dialog. */
export function ImagePlugin({ images, hosts }: ImageOrigins): React.ReactElement | null {
  const [editor] = useLexicalComposerContext()
  const [open, setOpen] = useState(false)
  useEffect(() => editor.registerCommand(OPEN_IMAGE_DIALOG_COMMAND, () => { setOpen(true); return true }, COMMAND_PRIORITY_EDITOR), [editor])
  return open ? <InsertImageDialog origins={{ images, hosts }} onClose={() => { setOpen(false) }} /> : null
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
  const image = useSelectionValue(readSelectedImage, sameImage)
  return image === null ? null : <ImageAltControls image={image} />
}

/** The alt text button and its dialog for the selected image. */
function ImageAltControls({ image }: { image: { key: string; altText: string } }): React.ReactElement {
  const [editor] = useLexicalComposerContext()
  const { ToolbarDivider, ToolButton } = useEditorParts()
  const [draft, setDraft] = useState<string | null>(null)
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
