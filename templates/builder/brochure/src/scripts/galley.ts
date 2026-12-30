/**
 * Lets Galley edit the page inside Studio: the visual editor draws the handles, and every change
 * Studio sends repaints the page. Outside a frame this does nothing.
 */
import { createBridge, type LiveData } from "@supatype/visual-editor"
import { isRecord } from "../blocks/data"
import { morph } from "../blocks/morph"
import { renderBlocks } from "../blocks/render"
import { env } from "../lib/env"

/** The model and values of the record being edited. */
type Live = Pick<LiveData, "model" | "data">

function repaint({ model, data }: Live): void {
  const list = document.querySelector('[data-supatype-blocks="body"]')
  if (model !== "Page" || list === null) return
  const shown = list.getAttribute("data-supatype-record")
  // Another page's values, sent just before editing moves there.
  if (shown !== null && data["id"] !== shown) return
  morph(list, renderBlocks(data["body"]))
  document.querySelector("[data-waiting]")?.remove()
  if (typeof data["title"] !== "string") return
  document.title = data["title"]
  const link = document.querySelector('nav [aria-current="page"]')
  if (link !== null) link.textContent = data["title"]
}

/** What the preview's editor says in a `supatype:live` event, or null for anything else. */
function liveOf(event: Event): Live | null {
  const live: unknown = event instanceof CustomEvent ? event.detail : null
  if (!isRecord(live) || typeof live["model"] !== "string" || !isRecord(live["data"])) return null
  return { model: live["model"], data: live["data"] }
}

/** The app builder's preview brings its own editor in a script tag. A second one here would answer Studio twice. */
function followPreview(): void {
  document.addEventListener("supatype:live", (event) => {
    const live = liveOf(event)
    if (live !== null) repaint(live)
  })
  // Only the dev server's page reads drafts, so a published build carries none of it.
  if (import.meta.env.DEV) void import("./preview-drafts").then(({ showDrafts }) => showDrafts(repaint))
  // A saved page is already painted. Reading it again would bring back the published words over a draft.
  document.addEventListener("supatype:saved", (event) => {
    if (event instanceof CustomEvent && isRecord(event.detail) && event.detail["model"] === "Page") event.preventDefault()
  })
}

if (document.querySelector("script[data-studio-origin]") !== null) followPreview()
else {
  createBridge({
    onData: repaint,
    // With no Studio origin named, the bridge trusts Studio at the project's own address.
    ...(env.studioOrigin !== "" && { studioOrigin: env.studioOrigin }),
    ...(env.url !== "" && { clientUrl: env.url }),
  })
}
