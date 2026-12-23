import editorCss from "@supatype/editor/styles.css?raw"
import pageChromeCss from "./page-chrome.css?raw"

/** The tag of the one element that holds all editor chrome on the page. */
export const CHROME_TAG = "supatype-richtext-chrome"

/** The editor's chrome container on a page: a shadow root the page's CSS cannot reach. */
export interface ChromeHost {
  host: HTMLElement
  /** Where the editor's React tree renders, and where its bars and menus are placed. */
  container: HTMLElement
  destroy(): void
}

/**
 * Add the shadow-root host to the page. `data-su-richtext-chrome` is the marker the editor reads to
 * know focus moving into a bar or menu is not leaving the text.
 */
export function createChromeHost(): ChromeHost {
  const host = document.createElement(CHROME_TAG)
  host.setAttribute("data-su-richtext-chrome", "")
  const shadow = host.attachShadow({ mode: "open" })
  const style = document.createElement("style")
  style.textContent = `${editorCss}\n${pageChromeCss}`
  const container = document.createElement("div")
  container.className = "su-chrome-root"
  shadow.append(style, container)
  document.body.append(host)
  return { host, container, destroy: () => host.remove() }
}
