import {
  $getRoot,
  $getSelection,
  $isElementNode,
  $isRangeSelection,
  CLEAR_HISTORY_COMMAND,
  HISTORY_MERGE_TAG,
  SKIP_DOM_SELECTION_TAG,
  type LexicalEditor,
  type PointType,
} from "lexical"
import { $isSupatypeBlockNode } from "@supatype/editor"
import { isRecord, isSupatypeBlockNode } from "@supatype/types/lexical"
import { isEditorDocument } from "./live-value.js"

/** Marks an update that came from Studio, so it is never sent back. */
export const EXTERNAL_TAG = "supatype-external"

/** A document as JSON with its keys in a fixed order, so two equal documents compare equal as text. */
export function canonical(value: unknown): string {
  return JSON.stringify(value, (_key, inner: unknown) => {
    if (typeof inner !== "object" || inner === null || Array.isArray(inner)) return inner
    return Object.fromEntries(Object.entries(inner).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)))
  })
}

const MAX_UNACKNOWLEDGED = 32

/**
 * Tells Studio's echo of what this page sent from a change made elsewhere. It keeps the documents
 * sent and not yet heard back; an incoming document equal to one of them, or to what the editor
 * holds now, is an echo, and the sends before it are done with.
 */
export class EchoFilter {
  private sent: string[] = []

  record(document: unknown): void {
    this.sent = [...this.sent, canonical(document)].slice(-MAX_UNACKNOWLEDGED)
  }

  isEcho(incoming: unknown, current: unknown): boolean {
    const text = canonical(incoming)
    if (text === canonical(current)) return true
    const at = this.sent.indexOf(text)
    if (at < 0) return false
    this.sent = this.sent.slice(at + 1)
    return true
  }
}

/** Runs a callback on the next frame. Swapped for a manual one in tests. */
export interface FrameScheduler {
  request(callback: () => void): number
  cancel(id: number): void
}

export const BROWSER_FRAMES: FrameScheduler = {
  request: (callback) => requestAnimationFrame(callback),
  cancel: (id) => cancelAnimationFrame(id),
}

/** Collects edits and delivers only the latest, once per frame, and at once when asked to flush. */
export class Sender<T extends object = Record<string, unknown>> {
  private pending: T | null = null
  private frame: number | null = null

  constructor(
    private readonly deliver: (document: T) => void,
    private readonly frames: FrameScheduler = BROWSER_FRAMES,
  ) {}

  queue(document: T): void {
    this.pending = document
    this.frame ??= this.frames.request(() => { this.frame = null; this.flush() })
  }

  /** Deliver the waiting document now, if there is one. */
  flush(): void {
    if (this.frame !== null) this.frames.cancel(this.frame)
    this.frame = null
    const document = this.pending
    this.pending = null
    if (document !== null) this.deliver(document)
  }
}

/** How an incoming document differs from the one the editor holds. */
export type ExternalChange = "same" | "blocks" | "replace"

function rootChildren(document: unknown): unknown[] | null {
  if (!isEditorDocument(document)) return null
  const children = isRecord(document["root"]) ? document["root"]["children"] : null
  return Array.isArray(children) ? children : null
}

/** Whether `next` differs from `current` only in the entries of block nodes at the same positions. */
export function classifyExternal(current: unknown, next: unknown): ExternalChange {
  if (canonical(current) === canonical(next)) return "same"
  const before = rootChildren(current)
  const after = rootChildren(next)
  if (before === null || after === null || before.length !== after.length) return "replace"
  const sameShape = before.every((node, i) => {
    const other = after[i]
    return (isSupatypeBlockNode(node) && isSupatypeBlockNode(other)) || canonical(node) === canonical(other)
  })
  return sameShape ? "blocks" : "replace"
}

/** Write each block's new entry into the block node at the same position, leaving the text and the caret alone. */
function patchBlocks(editor: LexicalEditor, next: unknown): void {
  const entries = (rootChildren(next) ?? []).map((node) => (isSupatypeBlockNode(node) ? node.block : null))
  editor.update(
    () => {
      const children = $getRoot().getChildren()
      entries.forEach((entry, i) => {
        const node = children[i]
        if (entry !== null && node !== undefined && $isSupatypeBlockNode(node)) node.setBlock(entry)
      })
    },
    { tag: [HISTORY_MERGE_TAG, SKIP_DOM_SELECTION_TAG, EXTERNAL_TAG] },
  )
}

/** A caret as a top-level block's index and the characters before it inside that block. */
export interface Caret {
  index: number
  offset: number
}

function offsetWithin(point: PointType): number {
  const top = point.getNode().getTopLevelElement()
  if (top === null || !$isElementNode(top)) return 0
  let total = 0
  for (const leaf of top.getAllTextNodes()) {
    if (leaf.is(point.getNode())) return total + point.offset
    total += leaf.getTextContentSize()
  }
  return total
}

/** Where the caret is, or null when the editor has none. */
export function captureCaret(editor: LexicalEditor): Caret | null {
  return editor.getEditorState().read(() => {
    const selection = $getSelection()
    if (!$isRangeSelection(selection)) return null
    const top = selection.anchor.getNode().getTopLevelElement()
    return top === null ? null : { index: top.getIndexWithinParent(), offset: offsetWithin(selection.anchor) }
  })
}

/** Put the caret back at `caret`, or as near as the document now allows. */
export function restoreCaret(editor: LexicalEditor, caret: Caret): void {
  editor.update(() => {
    const children = $getRoot().getChildren()
    const top = children[Math.min(caret.index, children.length - 1)]
    if (top === undefined || !$isElementNode(top)) return
    let left = caret.offset
    for (const leaf of top.getAllTextNodes()) {
      const size = leaf.getTextContentSize()
      if (left <= size) { leaf.select(left, left); return }
      left -= size
    }
    top.selectEnd()
  }, { tag: [HISTORY_MERGE_TAG, EXTERNAL_TAG] })
}

/** Load `next` in place of the whole document. False when the editor cannot read it. */
function replaceDocument(editor: LexicalEditor, next: unknown, keepCaret: boolean): boolean {
  const caret = keepCaret ? captureCaret(editor) : null
  try {
    editor.setEditorState(editor.parseEditorState(JSON.stringify(next)), { tag: HISTORY_MERGE_TAG })
  } catch (error) {
    console.error("[supatype] rich text: Studio sent a document this editor cannot read, so it was not applied.", error)
    return false
  }
  if (caret !== null) restoreCaret(editor, caret)
  editor.dispatchCommand(CLEAR_HISTORY_COMMAND, undefined)
  return true
}

/**
 * Bring the editor to `next`, which Studio changed. Changes to block entries patch the block nodes
 * in place so the caret stays; anything else loads the document and puts the caret back by position.
 */
export function applyExternal(editor: LexicalEditor, next: unknown, focused: boolean): ExternalChange {
  const kind = classifyExternal(editor.getEditorState().toJSON(), next)
  if (kind === "blocks") patchBlocks(editor, next)
  else if (kind === "replace") replaceDocument(editor, next, focused)
  return kind
}
