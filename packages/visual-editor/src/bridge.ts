import {
  blockAddMessage,
  blockDeleteMessage,
  blockDeselectMessage,
  blockDuplicateMessage,
  blockMoveMessage,
  fieldInputMessage,
  insertAtMessage,
  blockSelectMessage,
  parseBridgeMessage,
  previewMessageOf,
  readyMessage,
  recordKey,
  recordOpenMessage,
  type BlockPath,
  type BridgeFeature,
  type BridgeMessage,
  type RecordRef,
} from "@supatype/client/bindings"
import { swapAssets } from "./assets.js"
import { Browse, type Target } from "./browse.js"
import { defineElements } from "./elements.js"
import { startEditor, type BlockActions, type Editor } from "./editor.js"
import type { LiveData } from "./edit-context.js"
import { isObject } from "./objects.js"
import { trustedOrigins, type StudioOrigins } from "./origins.js"
import { PageContext } from "./page-context.js"
import { restoreScroll } from "./reload.js"
import { attachRichText, type RichTextHook } from "./rich-text-loader.js"
import { SaveFollower } from "./saved.js"
import { Scope } from "./scope.js"
import { caretOffset } from "./text.js"

/** What this page build can do, as it tells Studio in `ready`: a feature is added here once its editing is built, not before. */
const PAGE_FEATURES: readonly BridgeFeature[] = ["live", "blocks", "fields", "text", "richtext"]

export type { LiveData }

export interface BridgeOptions {
  /** Where Studio is served, as a URL or origin, or a list of them. Only messages from these are believed. */
  studioOrigin?: StudioOrigins
  /** The project's client URL. With no `studioOrigin`, Studio is trusted at its origin, and at Supatype Cloud's for a Cloud project. */
  clientUrl?: string
  /** Called with the record and language each time Studio sends them. */
  onData?: (live: LiveData) => void
  /** Called when the editing language changes. */
  onLocale?: (language: { locale: string; defaultLocale: string }) => void
  /** Where to import the rich text editor from, when it is not beside bridge.js or in the npm package. */
  richTextUrl?: string
}

export interface Bridge {
  destroy(): void
}

/** The event name a page listens for on `document` to re-render from live data. */
export const LIVE_EVENT = "supatype:live"

const NOOP: Bridge = { destroy: () => undefined }

/** What a page does with each thing Studio sends: the live record, the editing language, and the edit chrome. */
class Session {
  private editor: Editor | null = null
  private browse: Browse | null = null
  /** How many times smaller than it is Studio shows the page. */
  private zoom = 1
  /** The field the person clicked to open a record, to be given the caret once that record is edited. */
  private clicked: { key: string; element: Element; offset: number | null } | null = null
  private readonly painted = new WeakSet<Element>()
  private readonly saves = new SaveFollower()
  /** Stops swapping signed image addresses in, putting the stored ones back; null while not editing. */
  private restoreImages: (() => void) | null = null
  private readonly context: PageContext
  private readonly richText: RichTextHook

  constructor(
    private readonly options: BridgeOptions,
    private readonly actions: BlockActions,
    send: (message: BridgeMessage) => void,
  ) {
    this.context = new PageContext(send)
    this.richText = attachRichText(this.context, options.richTextUrl)
  }

  /** Studio sent the record being edited, in the form `useLivePreview` also accepts. */
  live(data: unknown): boolean {
    const preview = previewMessageOf(data)
    if (preview === null) return false
    if (typeof preview.model === "string" && isObject(preview.data)) this.publish({ ...preview, model: preview.model, data: preview.data })
    return true
  }

  apply(message: BridgeMessage): void {
    if (message.type === "supatype:edit") this.edit(message.on, message.record)
    else if (message.type === "supatype:browse") this.setBrowsing(message.on, message.scale)
    else if (message.type === "supatype:record-saved") this.saves.follow({ record: message.record, fields: message.fields, painted: this.painted })
    else if (message.type === "supatype:select") this.select(message.field, message.path)
    else if (message.type === "supatype:locale") this.language(message.locale, message.defaultLocale)
    else if (message.type === "supatype:asset-urls") this.context.setAssetUrls(message.urls)
  }

  end(): void {
    this.edit(false)
    this.setBrowsing(false)
    this.saves.stop()
  }

  private edit(on: boolean, record?: RecordRef): void {
    this.editor?.destroy()
    this.changeScope(on ? record ?? null : null)
    this.editor = on ? startEditor(this.actions, this.context.scope) : null
    this.editor?.drawnAt(this.zoom)
    this.richText.setEditing(on)
    this.restoreImages?.()
    this.restoreImages = on ? swapAssets(document.body, this.context) : null
    if (record !== undefined && on) this.focusClicked(record)
    this.browse?.schedule()
  }

  private changeScope(record: RecordRef | null): void {
    const before = this.context.scope.record
    // Rich text editors are tied to the elements they started on, so they stop when another record is edited.
    if (before !== record && (before === null || record === null || recordKey(before) !== recordKey(record))) this.richText.setEditing(false)
    this.context.scope = new Scope(record, () => this.context.live(), this.painted)
  }

  private setBrowsing(on: boolean, scale = 1): void {
    this.zoom = Math.max(1 / scale, 1)
    this.editor?.drawnAt(this.zoom)
    if (!on) this.browse?.destroy()
    this.browse = on ? (this.browse ?? new Browse({ scope: () => this.context.scope, picked: (target) => this.picked(target) })) : null
    this.browse?.drawnAt(this.zoom)
  }

  private picked({ element, record, field }: Target): void {
    this.context.send(recordOpenMessage(record, field ?? undefined))
    if (field === null) return
    const offset = caretOffset(element)
    const open = this.context.scope.record !== null && this.context.scope.holds(element)
    if (open) this.editor?.focus(element, offset)
    this.clicked = open ? null : { key: recordKey(record), element, offset }
  }

  private focusClicked(record: RecordRef): void {
    if (this.clicked?.key === recordKey(record)) this.editor?.focus(this.clicked.element, this.clicked.offset)
    this.clicked = null
  }

  private select(field: string, path: BlockPath | null): void {
    this.editor?.select(field, path)
    this.context.select(field, path)
  }

  private language(locale: string, defaultLocale: string): void {
    this.options.onLocale?.({ locale, defaultLocale })
    const last = this.context.live()
    if (last !== null) this.publish({ ...last, locale, defaultLocale })
  }

  private publish(live: LiveData): void {
    document.dispatchEvent(new CustomEvent(LIVE_EVENT, { bubbles: true, composed: true, detail: live }))
    this.options.onData?.(live)
    this.context.publish(live)
    if (this.context.scope.record !== null && this.context.scope.owns(live)) this.editor?.update()
  }
}

function blockActionsFor(send: (message: BridgeMessage) => void): BlockActions {
  return {
    select: (field, path) => send(blockSelectMessage(field, path)),
    deselect: () => send(blockDeselectMessage()),
    move: (field, from, to) => send(blockMoveMessage(field, from, to)),
    duplicate: (field, path) => send(blockDuplicateMessage(field, path)),
    remove: (field, path) => send(blockDeleteMessage(field, path)),
    add: (field, at, line) => send(line === undefined ? blockAddMessage(field, at) : insertAtMessage(field, at, line.x, line.y, { default: line.default })),
    input: (field, text, target) => send(fieldInputMessage(field, text, target)),
  }
}

/**
 * Connect this page to the Studio framing it. Does nothing unless the page is framed, and listens
 * only to the window that frames it, at the origins named in the options. Chrome is drawn only
 * between `supatype:edit` messages that turn it on and off.
 */
export function createBridge(options: BridgeOptions = {}): Bridge {
  defineElements()
  if (window.parent === window) return NOOP
  const trusted = trustedOrigins(options.studioOrigin, options.clientUrl)
  if (trusted.size === 0) {
    console.warn("[supatype] data-studio-origin is not set.")
    return NOOP
  }
  let peer: string | null = null
  const send = (message: BridgeMessage): void => {
    for (const origin of peer === null ? trusted : [peer]) window.parent.postMessage(message, origin)
  }
  const session = new Session(options, blockActionsFor(send), send)
  const onMessage = (event: MessageEvent): void => {
    if (event.source !== window.parent || !trusted.has(event.origin)) return
    peer = event.origin
    if (session.live(event.data)) return
    const message = parseBridgeMessage(event.data)
    if (message !== null) session.apply(message)
  }

  window.addEventListener("message", onMessage)
  const stopScrolling = restoreScroll()
  send(readyMessage(PAGE_FEATURES, { records: true }))
  return {
    destroy() {
      stopScrolling()
      window.removeEventListener("message", onMessage)
      session.end()
    },
  }
}
