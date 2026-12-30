import type { BlockPath, BridgeMessage } from "@supatype/client/bindings"
import type { EditContext, LiveData } from "./edit-context.js"
import { Scope } from "./scope.js"

type LiveListener = (live: LiveData) => void
type SelectListener = (field: string, path: BlockPath | null) => void

/** The bridge's `EditContext`: it keeps the record Studio last sent and passes on what the bridge hears. */
export class PageContext implements EditContext {
  private last: LiveData | null = null
  private assets: ReadonlyMap<string, string> = new Map()
  private readonly assetListeners = new Set<() => void>()
  private readonly liveListeners = new Set<LiveListener>()
  private readonly selectListeners = new Set<SelectListener>()

  /** What is being edited: the whole page, or one record. */
  scope = new Scope()

  constructor(readonly send: (message: BridgeMessage) => void) {}

  holds(element: Element): boolean {
    return this.scope.holds(element)
  }

  live(): LiveData | null {
    return this.last
  }

  onLive(cb: LiveListener): () => void {
    this.liveListeners.add(cb)
    return () => this.liveListeners.delete(cb)
  }

  onSelect(cb: SelectListener): () => void {
    this.selectListeners.add(cb)
    return () => this.selectListeners.delete(cb)
  }

  assetUrls(): ReadonlyMap<string, string> {
    return this.assets
  }

  onAssetUrls(cb: () => void): () => void {
    this.assetListeners.add(cb)
    return () => this.assetListeners.delete(cb)
  }

  /** Studio's signed addresses for the record's private images, keyed by the address each is stored under. */
  setAssetUrls(urls: Record<string, string>): void {
    this.assets = new Map(Object.entries(urls))
    for (const cb of this.assetListeners) cb()
  }

  publish(live: LiveData): void {
    this.last = live
    // Another record's values, sent just before editing moves there, must not reach the editors of this one.
    if (this.scope.owns(live)) for (const cb of this.liveListeners) cb(live)
  }

  select(field: string, path: BlockPath | null): void {
    for (const cb of this.selectListeners) cb(field, path)
  }
}
