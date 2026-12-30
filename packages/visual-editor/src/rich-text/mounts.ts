import { RICHTEXT_ATTRIBUTES, RICHTEXT_EVENTS, type SlotDetail, type SlotGoneDetail } from "@supatype/client/bindings"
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

/** The wait before asking again doubles from one frame up to a second, for about half a minute in all. */
const FIRST_RETRY_MS = 16
const MAX_RETRY_MS = 1000
const MAX_CLAIMS = 40

/** Dispatch `name` on `mount`, with `detail` when there is some. */
export function fire(mount: Element, name: string, detail?: SlotDetail | SlotGoneDetail): void {
  mount.dispatchEvent(new CustomEvent(name, { bubbles: false, ...(detail !== undefined && { detail }) }))
}

/**
 * Claim `element` until the site answers. A claim sent before the site's component is listening,
 * as happens while a server-rendered page is still hydrating, is simply lost. `onReady` runs once;
 * the return value stops the asking.
 */
function claimUntilReady(element: HTMLElement, onReady: () => void): () => void {
  let timer: ReturnType<typeof setTimeout> | undefined
  let done = false
  let asked = 0
  let delay = FIRST_RETRY_MS
  const cancel = (): void => {
    done = true
    clearTimeout(timer)
    element.removeEventListener(RICHTEXT_EVENTS.ready, ready)
  }
  const ready = (): void => { cancel(); onReady() }
  const ask = (): void => {
    fire(element, RICHTEXT_EVENTS.claim)
    asked += 1
    if (done || asked >= MAX_CLAIMS) return
    timer = setTimeout(ask, delay)
    delay = Math.min(delay * 2, MAX_RETRY_MS)
  }
  element.addEventListener(RICHTEXT_EVENTS.ready, ready)
  ask()
  return cancel
}

/**
 * Finds the site's rich text mounts, now and as they appear, and hands each over: it asks the site
 * to empty the mount (`claim`), starts editing when the site answers `ready`, and gives the mount
 * back (`release`) when the mount goes or editing stops.
 */
export class MountRegistry {
  private readonly claimed = new Map<HTMLElement, Claimed>()
  private readonly observer = new MutationObserver(() => this.scan())

  constructor(
    private readonly begin: BeginMount,
    private readonly holds: (element: Element) => boolean = () => true,
  ) {}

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
      if (!this.holds(element)) continue
      present.add(element)
      if (!this.claimed.has(element)) this.claim(element)
    }
    for (const element of [...this.claimed.keys()]) if (!present.has(element)) this.release(element)
  }

  private claim(element: HTMLElement): void {
    const loc = fieldLocation(element)
    if (loc === null) return
    const entry: Claimed = { handle: null, cancel: () => undefined }
    this.claimed.set(element, entry)
    entry.cancel = claimUntilReady(element, () => { entry.handle = this.begin(element, loc) })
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
