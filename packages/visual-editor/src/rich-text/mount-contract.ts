// A local copy of the contract that `@supatype/client/bindings` exports from richtext-mount.ts.
// It is replaced by that import when the react work merges; the values must stay identical.

/** The attributes a site's rich text mount carries. */
export const RICHTEXT_ATTRIBUTES = {
  mount: "data-supatype-richtext",
  slot: "data-supatype-slot",
  editing: "data-supatype-editing",
} as const

/** The events passed between the module and a mount, dispatched on the mount element and not bubbling. */
export const RICHTEXT_EVENTS = {
  claim: "supatype:richtext-claim",
  ready: "supatype:richtext-ready",
  release: "supatype:richtext-release",
  slot: "supatype:richtext-slot",
  slotGone: "supatype:richtext-slot-gone",
} as const

/** A block's empty element, which the site fills with its own component. */
export interface SlotDetail {
  key: string
  element: HTMLElement
  block: { type: string; data: Record<string, unknown> }
}

export interface SlotGoneDetail {
  key: string
}

/** Dispatch `name` on `mount`, with `detail` when there is some. */
export function fire(mount: Element, name: string, detail?: SlotDetail | SlotGoneDetail): void {
  mount.dispatchEvent(new CustomEvent(name, { bubbles: false, ...(detail !== undefined && { detail }) }))
}
