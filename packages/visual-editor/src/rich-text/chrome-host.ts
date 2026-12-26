import editorCss from "@supatype/editor/styles.css?raw"
import pageChromeCss from "./page-chrome.css?raw"
import { RICH_TEXT_LAYER } from "../layers.js"

/** The tag of the one element that holds all editor chrome on the page. */
export const CHROME_TAG = "supatype-richtext-chrome"

/** The editor's chrome container on a page: a shadow root the page's CSS cannot reach. */
export interface ChromeHost {
  host: HTMLElement
  /** Where the editor's React tree renders. */
  container: HTMLElement
  /** Where its bars and menus are placed. The shadow root itself, so the editor knows the host element as its own. */
  portal: ShadowRoot
  destroy(): void
}

/**
 * Add the shadow-root host to the page. `data-su-richtext-chrome` is the marker the editor reads to
 * know focus moving into a bar or menu is not leaving the text.
 */
export function createChromeHost(): ChromeHost {
  const host = document.createElement(CHROME_TAG)
  host.setAttribute("data-su-richtext-chrome", "")
  host.style.cssText = `position:relative;z-index:${RICH_TEXT_LAYER}`
  const shadow = host.attachShadow({ mode: "open" })
  const style = document.createElement("style")
  style.textContent = `${editorCss}\n${pageChromeCss}`
  const container = document.createElement("div")
  shadow.append(style, container)
  document.body.append(host)
  return { host, container, portal: shadow, destroy: () => host.remove() }
}
