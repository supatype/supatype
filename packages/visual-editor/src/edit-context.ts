import type { BlockPath, BridgeMessage } from "@supatype/client/bindings"

/** The record being edited, as Studio last sent it: the page re-renders from this. */
export interface LiveData {
  model: string
  data: Record<string, unknown>
  /** The language Studio is editing in; null until Studio says. */
  locale: string | null
  defaultLocale: string | null
}

/**
 * What the lazy rich text module is given by the bridge: the one way it talks to Studio. It has no
 * message listener of its own, so what it hears is exactly what the bridge already trusted.
 */
export interface EditContext {
  send(message: BridgeMessage): void
  /** Whether `element` is part of what is being edited. */
  holds(element: Element): boolean
  /** The record as Studio last sent it, or null before the first one. */
  live(): LiveData | null
  onLive(cb: (live: LiveData) => void): () => void
  /** Studio selected a block (`path` set) or cleared the selection (null). */
  onSelect(cb: (field: string, path: BlockPath | null) => void): () => void
  /** Signed addresses for stored images, keyed by the address the document stores. Empty until Studio sends some. */
  assetUrls(): ReadonlyMap<string, string>
  onAssetUrls(cb: () => void): () => void
}
