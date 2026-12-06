import { tk } from "./tokens.js"

const FOCUS = "focus-visible:outline-none focus-visible:ring-2"

/**
 * The ring a control shows while it has keyboard focus. `base` sits on the control's edge, `offset`
 * stands off it by 2px and `inset` draws inside it, for a control whose neighbours would clip it.
 * `plainOffset` has Button's shape in Tailwind's default ring colour, because Button has no ring token.
 */
export const FOCUS_RING = {
  plainOffset: `${FOCUS} focus-visible:ring-offset-2`,
  base: `${FOCUS} ${tk.focusVisibleRingRing}`,
  offset: `${FOCUS} focus-visible:ring-offset-2 ${tk.focusVisibleRingRing}`,
  inset: `${FOCUS} focus-visible:ring-inset ${tk.focusVisibleRingRing}`,
} as const

/** A disabled control does not react to the pointer and is dimmed. */
export const DISABLED = "disabled:pointer-events-none disabled:opacity-50"

/** A full-width, left-aligned row that holds a label: the base of ListButton and DisclosureButton. */
export const ROW = "flex w-full min-w-0 items-center gap-2 text-left transition-colors"
