import React from "react"
import { createRoot, type Root } from "react-dom/client"
import type { RenderBlock } from "@supatype/editor"
import { blockSelectMessage, fieldInputMessage, insertAtMessage, RICHTEXT_ATTRIBUTES, type BlockPath } from "@supatype/client/bindings"
import { emptyRichTextDocument, richTextIsEmpty } from "@supatype/editor"
import type { SerializedEditorState } from "@supatype/editor/document"
import { isRecord } from "@supatype/types/lexical"
import type { LexicalEditor } from "lexical"
import type { EditContext, LiveData } from "../edit-context.js"
import type { CaretRequest } from "./caret.js"
import { createChromeHost, type ChromeHost } from "./chrome-host.js"
import { documentAt, placeholderText } from "./live-value.js"
import type { FieldLocation } from "../field-location.js"
import type { MountHandle } from "./mounts.js"
import { PageBlockSlot, type SlotHooks } from "./page-block-slot.js"
import { PageRichText, type InsertPoint } from "./PageRichText.js"
import { registerSafePaste } from "./paste.js"
import { showPlaceholder } from "./placeholder.js"
import { applyExternal, EchoFilter, Sender } from "./sync.js"

const DEFAULT_PLACEHOLDER = "Write something…"

/** What one edited mount is made of. */
export interface SessionTarget {
  ctx: EditContext
  element: HTMLElement
  loc: FieldLocation
  caret: CaretRequest
}

/** The path of the block node at root child `index` of the field `loc` names: a node step last, as the protocol allows. */
export function nodePath(loc: FieldLocation, index: number): BlockPath {
  return [...(loc.path ?? []), { field: loc.sub ?? loc.field, node: index }]
}

function listen(target: EventTarget, type: string, handler: (event: Event) => void, capture = false): () => void {
  target.addEventListener(type, handler, capture)
  return () => target.removeEventListener(type, handler, capture)
}

/** A link press in the text edits the text; it does not leave the page. */
function stopLinks(event: Event): void {
  if (event.target instanceof Element && event.target.closest("a") !== null) event.preventDefault()
}

/** The editor over one site mount: it loads Studio's document, sends what is typed, and applies what Studio changes. */
export class EditSession implements MountHandle {
  private readonly chrome: ChromeHost = createChromeHost()
  private readonly root: Root = createRoot(this.chrome.container)
  private readonly sender: Sender
  private readonly hooks: SlotHooks
  private readonly cleanups: Array<() => void> = []
  private echo = new EchoFilter()
  private editor: LexicalEditor | null = null
  /** Lets go of what was registered on the current editor. */
  private detach: (() => void) | null = null
  private locale: string | null = null
  private generation = 0
  private value: unknown = undefined
  private placeholder = DEFAULT_PLACEHOLDER

  constructor(private readonly target: SessionTarget) {
    this.sender = new Sender((document) => this.deliver(document))
    this.hooks = { mount: target.element, onSelect: (index) => target.ctx.send(blockSelectMessage(target.loc.field, nodePath(target.loc, index))) }
  }

  start(): void {
    const { ctx, element } = this.target
    element.setAttribute(RICHTEXT_ATTRIBUTES.editing, "")
    this.cleanups.push(
      ctx.onLive((live) => this.onLive(live)),
      ctx.onSelect(() => this.takeCaret()),
      listen(element, "focusout", () => this.sender.flush()),
      listen(element, "click", stopLinks, true),
      listen(window, "pagehide", () => this.sender.flush()),
    )
    const live = ctx.live()
    if (live !== null) this.onLive(live)
  }

  stop(): void {
    this.sender.flush()
    for (const cleanup of this.cleanups.splice(0)) cleanup()
    this.detach?.()
    // The site takes the element back right after this, so the editor must have let go of it first.
    this.editor?.setRootElement(null)
    this.root.unmount()
    this.chrome.destroy()
    this.target.element.removeAttribute(RICHTEXT_ATTRIBUTES.editing)
  }

  private deliver(document: Record<string, unknown>): void {
    const { ctx, loc } = this.target
    this.echo.record(document)
    ctx.send(fieldInputMessage(loc.field, document, { ...(loc.path !== undefined && { path: loc.path }), ...(loc.sub !== undefined && { sub: loc.sub }) }))
  }

  private onLive(live: LiveData): void {
    const doc = documentAt(live, this.target.loc)
    const placeholder = placeholderText(live, this.target.loc) || DEFAULT_PLACEHOLDER
    if (this.editor === null || this.locale !== live.locale) this.remount(live.locale, doc, placeholder)
    else if (placeholder !== this.placeholder) this.repaint(placeholder)
    else this.external(doc)
  }

  /** Another language, or the first record: load the document fresh, dropping the sends of the old one. */
  private remount(locale: string | null, doc: Record<string, unknown> | null, placeholder: string): void {
    this.sender.flush()
    this.echo = new EchoFilter()
    this.editor = null
    this.locale = locale
    this.generation += 1
    this.value = doc ?? undefined
    this.placeholder = placeholder
    this.render()
  }

  private repaint(placeholder: string): void {
    this.placeholder = placeholder
    this.attach()
    this.render()
  }

  private external(doc: Record<string, unknown> | null): void {
    const editor = this.editor
    if (editor === null) return
    const current = editor.getEditorState().toJSON()
    if (doc === null && richTextIsEmpty(current)) return
    const incoming = doc ?? emptyRichTextDocument()
    if (this.echo.isEcho(incoming, current)) return
    applyExternal(editor, incoming, document.activeElement === this.target.element)
  }

  /** Register on the current editor what the page needs of it: safe paste, and the placeholder of an empty mount. */
  private attach(): void {
    this.detach?.()
    this.detach = null
    if (this.editor === null) return
    const unpaste = registerSafePaste(this.editor)
    const unmark = showPlaceholder(this.target.element, this.editor, this.placeholder)
    this.detach = () => { unpaste(); unmark() }
  }

  private readonly onEditor = (editor: LexicalEditor): void => {
    this.editor = editor
    this.attach()
    this.takeCaret()
  }

  /**
   * Put the caret in this text when Studio selects its block and it holds nothing, as a block just
   * added does. Only while the page has focus: someone working in Studio's form keeps their place.
   */
  private takeCaret(): void {
    const { element, loc, caret } = this.target
    const editor = this.editor
    if (editor === null || !richTextIsEmpty(editor.getEditorState().toJSON()) || !document.hasFocus() || !caret.take(loc)) return
    element.focus()
    editor.focus()
  }

  private readonly onChange = (json: SerializedEditorState): void => {
    if (isRecord(json)) this.sender.queue(json)
  }

  private readonly renderBlock: RenderBlock = ({ block }) => <PageBlockSlot block={block} hooks={this.hooks} />

  private readonly onInsertRequest = (index: number, at: InsertPoint): void => {
    const { ctx, loc } = this.target
    ctx.send(insertAtMessage(loc.field, nodePath(loc, index), at.x, at.y))
  }

  private render(): void {
    this.root.render(
      <PageRichText
        element={this.target.element}
        portalRoot={this.chrome.portal}
        documentKey={String(this.generation)}
        value={this.value}
        placeholder={this.placeholder}
        onChange={this.onChange}
        onEditor={this.onEditor}
        onInsertRequest={this.onInsertRequest}
        renderBlock={this.renderBlock}
      />,
    )
  }
}
