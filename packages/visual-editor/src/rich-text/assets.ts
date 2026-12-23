import type { EditContext } from "../edit-context.js"

/** Remembers the address the document stores, so a renewed signed address can replace the old one. */
const STORED = "data-su-stored-src"

/** The images under `root` whose stored address Studio has a signed one for. */
function swap(root: HTMLElement, urls: ReadonlyMap<string, string>): void {
  for (const image of root.querySelectorAll("img")) {
    const stored = image.getAttribute(STORED) ?? image.getAttribute("src") ?? ""
    const signed = urls.get(stored)
    if (signed === undefined || image.getAttribute("src") === signed) continue
    image.setAttribute(STORED, stored)
    image.setAttribute("src", signed)
  }
}

/**
 * Show private images while editing: each `img` under `root` whose `src` is a stored address in the
 * signed list is pointed at the signed address. Only the DOM changes; the documents sent to Studio
 * come from the editor's state, so a signed address is never saved. The swap sets only addresses it has not already set, so it does not trigger itself. Returns the way to stop.
 */
export function swapAssets(root: HTMLElement, ctx: Pick<EditContext, "assetUrls" | "onAssetUrls">): () => void {
  const run = (): void => swap(root, ctx.assetUrls())
  const observer = new MutationObserver(run)
  observer.observe(root, { childList: true, subtree: true, attributes: true, attributeFilter: ["src"] })
  const off = ctx.onAssetUrls(run)
  run()
  return () => { observer.disconnect(); off() }
}
