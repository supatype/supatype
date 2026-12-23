import {
  blockAddMessage,
  blockDeleteMessage,
  blockDuplicateMessage,
  blockMoveMessage,
  fieldInputMessage,
  blockSelectMessage,
  parseBridgeMessage,
  previewMessageOf,
  readyMessage,
  type BridgeFeature,
  type BridgeMessage,
} from "@supatype/client/bindings"
import { defineElements } from "./elements.js"
import { startEditor, type BlockActions, type Editor } from "./editor.js"

/** What this page build can do, as it tells Studio in `ready`: a feature is added here once its editing is built, not before. */
const PAGE_FEATURES: readonly BridgeFeature[] = ["live", "blocks", "fields", "text"]
import { findBlock } from "./markers.js"
import { trustedOrigins, type StudioOrigins } from "./origins.js"

/** The record being edited, as Studio last sent it: the page re-renders from this. */
export interface LiveData {
  model: string
  data: Record<string, unknown>
  /** The language Studio is editing in; null until Studio says. */
  locale: string | null
  defaultLocale: string | null
}

export interface BridgeOptions {
  /** Where Studio is served, as a URL or origin, or a list of them. Only messages from these are believed. */
  studioOrigin?: StudioOrigins
  /** The project's client URL. With no `studioOrigin`, Studio is trusted at its origin, and at Supatype Cloud's for a Cloud project. */
  clientUrl?: string
  /** Called with the record and language each time Studio sends them. */
  onData?: (live: LiveData) => void
  /** Called when the editing language changes. */
  onLocale?: (language: { locale: string; defaultLocale: string }) => void
}

export interface Bridge {
  destroy(): void
}

/** The event name a page listens for on `document` to re-render from live data. */
export const LIVE_EVENT = "supatype:live"

const NOOP: Bridge = { destroy: () => undefined }

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

/** What a page does with each thing Studio sends: the live record, the editing language, and the edit chrome. */
class Session {
  private editor: Editor | null = null
  private last: LiveData | null = null

  constructor(
    private readonly options: BridgeOptions,
    private readonly actions: BlockActions,
  ) {}

  /** Studio sent the record being edited, in the form `useLivePreview` also accepts. */
  live(data: unknown): boolean {
    const preview = previewMessageOf(data)
    if (preview === null) return false
    if (typeof preview.model === "string" && isRecord(preview.data)) this.publish({ ...preview, model: preview.model, data: preview.data })
    return true
  }

  apply(message: BridgeMessage): void {
    if (message.type === "supatype:edit") this.edit(message.on)
    else if (message.type === "supatype:select") this.editor?.setSelected(message.path === null ? null : findBlock(message.field, message.path))
    else if (message.type === "supatype:locale") this.language(message.locale, message.defaultLocale)
  }

  end(): void {
    this.edit(false)
  }

  private edit(on: boolean): void {
    this.editor?.destroy()
    this.editor = on ? startEditor(this.actions) : null
  }

  private language(locale: string, defaultLocale: string): void {
    this.options.onLocale?.({ locale, defaultLocale })
    if (this.last !== null) this.publish({ ...this.last, locale, defaultLocale })
  }

  private publish(live: LiveData): void {
    this.last = live
    document.dispatchEvent(new CustomEvent(LIVE_EVENT, { bubbles: true, composed: true, detail: live }))
    this.options.onData?.(live)
  }
}

function blockActionsFor(send: (message: BridgeMessage) => void): BlockActions {
  return {
    select: (field, path) => send(blockSelectMessage(field, path)),
    move: (field, from, to) => send(blockMoveMessage(field, from, to)),
    duplicate: (field, path) => send(blockDuplicateMessage(field, path)),
    remove: (field, path) => send(blockDeleteMessage(field, path)),
    add: (field, at) => send(blockAddMessage(field, at)),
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
    console.warn("[supatype] visual editor: no Studio origin is set, so it will ignore every message. Set data-studio-origin.")
    return NOOP
  }
  let peer: string | null = null
  const send = (message: BridgeMessage): void => {
    for (const origin of peer === null ? trusted : [peer]) window.parent.postMessage(message, origin)
  }
  const session = new Session(options, blockActionsFor(send))
  const onMessage = (event: MessageEvent): void => {
    if (event.source !== window.parent || !trusted.has(event.origin)) return
    peer = event.origin
    if (session.live(event.data)) return
    const message = parseBridgeMessage(event.data)
    if (message !== null) session.apply(message)
  }

  window.addEventListener("message", onMessage)
  send(readyMessage(PAGE_FEATURES))
  return {
    destroy() {
      window.removeEventListener("message", onMessage)
      session.end()
    },
  }
}
