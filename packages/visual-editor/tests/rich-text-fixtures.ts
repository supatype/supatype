import type { SerializedEditorState } from "@supatype/editor/document"
import type { BlockPath } from "@supatype/client/bindings"
import type { EditContext, LiveData } from "../src/edit-context.js"

/** A saved document of paragraphs, and blocks where a paragraph's text is `block:<type>`. */
export function doc(...lines: string[]): SerializedEditorState {
  const children = lines.map((line) =>
    line.startsWith("block:")
      ? { type: "supatype-block", version: 1, block: { type: line.slice(6), data: { n: 1 } } }
      : { type: "paragraph", version: 1, format: "", indent: 0, direction: null, textFormat: 0, textStyle: "", children: [{ type: "text", version: 1, text: line, format: 0, style: "", mode: "normal", detail: 0 }] },
  )
  return { root: { type: "root", version: 1, format: "", indent: 0, direction: null, children } }
}

export function live(data: Record<string, unknown>, locale: string | null = null, defaultLocale: string | null = null): LiveData {
  return { model: "Page", data, locale, defaultLocale }
}

export interface FakeContext extends EditContext {
  sent: unknown[]
  push(next: LiveData): void
  pushAssets(urls: Record<string, string>): void
  select(field: string, path: BlockPath | null): void
}

/** An `EditContext` that records what is sent and lets a test play Studio. */
export function fakeContext(initial: LiveData | null = null): FakeContext {
  let current = initial
  let assets = new Map<string, string>()
  const liveListeners = new Set<(next: LiveData) => void>()
  const assetListeners = new Set<() => void>()
  const selectListeners = new Set<(field: string, path: BlockPath | null) => void>()
  const sent: unknown[] = []
  return {
    sent,
    send: (message) => { sent.push(message) },
    holds: () => true,
    live: () => current,
    onLive: (cb) => { liveListeners.add(cb); return () => liveListeners.delete(cb) },
    onSelect: (cb) => { selectListeners.add(cb); return () => selectListeners.delete(cb) },
    assetUrls: () => assets,
    onAssetUrls: (cb) => { assetListeners.add(cb); return () => assetListeners.delete(cb) },
    push(next) { current = next; for (const cb of liveListeners) cb(next) },
    pushAssets(urls) { assets = new Map(Object.entries(urls)); for (const cb of assetListeners) cb() },
    select(field, path) { for (const cb of selectListeners) cb(field, path) },
  }
}
