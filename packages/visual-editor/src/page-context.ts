import type { BlockPath, BridgeMessage } from "@supatype/client/bindings"
import type { EditContext, LiveData } from "./edit-context.js"

type LiveListener = (live: LiveData) => void
type SelectListener = (field: string, path: BlockPath | null) => void

const NO_ASSET_URLS: ReadonlyMap<string, string> = new Map()

/** The bridge's `EditContext`: it keeps the record Studio last sent and passes on what the bridge hears. */
export class PageContext implements EditContext {
  private last: LiveData | null = null
  private readonly liveListeners = new Set<LiveListener>()
  private readonly selectListeners = new Set<SelectListener>()

  constructor(readonly send: (message: BridgeMessage) => void) {}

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

  /** The protocol has no message for signed image addresses yet, so there are none to give. */
  assetUrls(): ReadonlyMap<string, string> {
    return NO_ASSET_URLS
  }

  onAssetUrls(): () => void {
    return () => undefined
  }

  publish(live: LiveData): void {
    this.last = live
    for (const cb of this.liveListeners) cb(live)
  }

  select(field: string, path: BlockPath | null): void {
    for (const cb of this.selectListeners) cb(field, path)
  }
}
