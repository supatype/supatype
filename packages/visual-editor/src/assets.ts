import type { EditContext } from "./edit-context.js"

/** The address the page had, so it can be put back, and the signed one put in its place. */
const STORED = "data-su-stored-src"
const SIGNED = "data-su-signed-src"

/** The address the site gave `image`: the remembered one while ours is showing, else whatever it has now. */
function storedOf(image: HTMLImageElement): string {
  const src = image.getAttribute("src") ?? ""
  return src === image.getAttribute(SIGNED) ? image.getAttribute(STORED) ?? src : src
}

/** Point each image under `root` whose address Studio has a signed one for at that one. */
function swap(root: HTMLElement, urls: ReadonlyMap<string, string>): void {
  for (const image of root.querySelectorAll("img")) {
    const stored = storedOf(image)
    const signed = urls.get(stored)
    if (signed === undefined || image.getAttribute("src") === signed) continue
    image.setAttribute(STORED, stored)
    image.setAttribute(SIGNED, signed)
    image.setAttribute("src", signed)
  }
}

/** Give every swapped image its own address back, unless the site has since set another. */
function restore(root: HTMLElement): void {
  for (const image of root.querySelectorAll(`img[${SIGNED}]`)) {
    const stored = image.getAttribute(STORED)
    if (stored !== null && image.getAttribute("src") === image.getAttribute(SIGNED)) image.setAttribute("src", stored)
    image.removeAttribute(STORED)
    image.removeAttribute(SIGNED)
  }
}

/**
 * Show private images while editing: each `img` under `root` whose `src` is a stored address in the
 * signed list is pointed at the signed address, as images appear and as Studio renews the list. Only
 * the DOM changes, so a signed address is never saved. Returns the way to stop, which puts every
 * stored address back.
 */
export function swapAssets(root: HTMLElement, ctx: Pick<EditContext, "assetUrls" | "onAssetUrls">): () => void {
  const run = (): void => swap(root, ctx.assetUrls())
  const observer = new MutationObserver(run)
  observer.observe(root, { childList: true, subtree: true, attributes: true, attributeFilter: ["src"] })
  const off = ctx.onAssetUrls(run)
  run()
  return () => {
    observer.disconnect()
    off()
    restore(root)
  }
}
