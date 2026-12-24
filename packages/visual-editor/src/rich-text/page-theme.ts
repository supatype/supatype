import type { EditorThemeClasses } from "@supatype/editor"
import { RICHTEXT_ATTRIBUTES } from "@supatype/client/bindings"
import { EMPTY_ATTRIBUTE, PLACEHOLDER_PROPERTY } from "./placeholder.js"

/**
 * The classes Lexical puts on the text. The text is the site's own element, so the site's CSS styles
 * headings, paragraphs and links; only what has no tag of its own (underline, strikethrough) and the
 * block frames get a class here.
 */
export const PAGE_THEME = {
  text: {
    underline: "su-pg-underline",
    strikethrough: "su-pg-strikethrough",
    underlineStrikethrough: "su-pg-underline-strikethrough",
  },
  block: "su-pg-block",
  blockSelected: "su-pg-block-selected",
} satisfies EditorThemeClasses

const EDITING = `[${RICHTEXT_ATTRIBUTES.editing}]`

/** The page-side rules: a faint outline on hover, the text decorations, and block frames that add no box of their own. */
export const PAGE_THEME_CSS = `
${EDITING} { outline: none; cursor: text; }
${EDITING}:hover, ${EDITING}:focus-within { outline: 1px solid rgba(100, 116, 139, 0.35); outline-offset: 4px; }
${EDITING}[${EMPTY_ATTRIBUTE}] > :first-child::before { content: var(${PLACEHOLDER_PROPERTY}); float: left; height: 0; opacity: 0.45; pointer-events: none; white-space: pre-line; }
${EDITING} .su-pg-underline { text-decoration: underline; }
${EDITING} .su-pg-strikethrough { text-decoration: line-through; }
${EDITING} .su-pg-underline-strikethrough { text-decoration: underline line-through; }
${EDITING} .su-pg-block { display: contents; }
${EDITING} .su-pg-block-selected [${RICHTEXT_ATTRIBUTES.slot}] > * { outline: 2px solid #4f46e5; outline-offset: 2px; }
`

const STYLE_ATTRIBUTE = "data-supatype-richtext-theme"
let users = 0

/** Add the page-side rules to the document head while any mount is being edited. Returns the way to let go. */
export function installPageTheme(): () => void {
  if (users === 0) {
    const style = document.createElement("style")
    style.setAttribute(STYLE_ATTRIBUTE, "")
    style.textContent = PAGE_THEME_CSS
    document.head.append(style)
  }
  users += 1
  let released = false
  return () => {
    if (released) return
    released = true
    users -= 1
    if (users === 0) document.head.querySelector(`style[${STYLE_ATTRIBUTE}]`)?.remove()
  }
}
