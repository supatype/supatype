import { fire, RICHTEXT_ATTRIBUTES, RICHTEXT_EVENTS } from "./mount-contract.js"
import { fieldLocation, type FieldLocation } from "../field-location.js"

/** One mount being edited. */
export interface MountHandle {
  stop(): void
}

/** Starts editing a mount that said it is ready, and returns the way to stop. */
export type BeginMount = (element: HTMLElement, loc: FieldLocation) => MountHandle

interface Claimed {
  handle: MountHandle | null
  /** Stops waiting for the site to say it is ready. */
  cancel: () => void
}

const MOUNT_SELECTOR = `[${RICHTEXT_ATTRIBUTES.mount}]`

/**
 * Finds the site's rich text mounts, now and as they appear, and hands each over: it asks the site
 * to empty the mount (`claim`), starts editing when the site answers `ready`, and gives the mount
 * back (`release`) when the mount goes or editing stops.
 */
export class MountRegistry {
  private readonly claimed = new Map<HTMLElement, Claimed>()
  private readonly observer = new MutationObserver(() => this.scan())

  constructor(private readonly begin: BeginMount) {}

  start(): void {
    this.scan()
    this.observer.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: [RICHTEXT_ATTRIBUTES.mount] })
  }

  stop(): void {
    this.observer.disconnect()
    for (const element of [...this.claimed.keys()]) this.release(element)
  }

  private scan(): void {
    const present = new Set<HTMLElement>()
    for (const element of document.querySelectorAll<HTMLElement>(MOUNT_SELECTOR)) {
      present.add(element)
      if (!this.claimed.has(element)) this.claim(element)
    }
    for (const element of [...this.claimed.keys()]) if (!present.has(element)) this.release(element)
  }

  private claim(element: HTMLElement): void {
    const loc = fieldLocation(element)
    if (loc === null) return
    const onReady = (): void => { entry.handle = this.begin(element, loc) }
    const entry: Claimed = { handle: null, cancel: () => element.removeEventListener(RICHTEXT_EVENTS.ready, onReady) }
    element.addEventListener(RICHTEXT_EVENTS.ready, onReady, { once: true })
    this.claimed.set(element, entry)
    fire(element, RICHTEXT_EVENTS.claim)
  }

  private release(element: HTMLElement): void {
    const entry = this.claimed.get(element)
    this.claimed.delete(element)
    if (entry === undefined) return
    entry.cancel()
    entry.handle?.stop()
    fire(element, RICHTEXT_EVENTS.release)
  }
}
