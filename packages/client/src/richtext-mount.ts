/**
 * The contract between a site's `<RichText field="...">` and the in-page rich text editor.
 *
 * The site's component owns the element and its React tree. The editor module finds a mount by
 * its attribute and asks for it through these events, all dispatched on the mount element and none
 * of them bubbling. Both sides import this file, so neither can drift from the other.
 */

/** The attributes the two sides agree on. */
export const RICHTEXT_ATTRIBUTES = {
  /** On the wrapper of an editable rich text field. */
  mount: "data-supatype-richtext",
  /** On the empty element a block inside the document is drawn into while editing. */
  slot: "data-supatype-slot",
  /** On a mount while the editor owns its children. */
  editing: "data-supatype-editing",
} as const

/** The events, by what they ask. */
export const RICHTEXT_EVENTS = {
  /** Editor to site: hand the element over. The site clears its children. */
  claim: "supatype:richtext-claim",
  /** Site to editor: the children are gone and the element is yours. */
  ready: "supatype:richtext-ready",
  /** Editor to site: the element is yours again. The site draws static content. */
  release: "supatype:richtext-release",
  /** Editor to site: draw this block into `element`. */
  slot: "supatype:richtext-slot",
  /** Editor to site: the slot with this key is gone. */
  slotGone: "supatype:richtext-slot-gone",
} as const

/** A block inside the document, and the element the site draws it into. */
export interface SlotDetail {
  key: string
  element: HTMLElement
  block: { type: string; data: Record<string, unknown> }
}

/** The slot that is gone. */
export interface SlotGoneDetail {
  key: string
}
