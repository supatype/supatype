import { followDrafts } from "./drafts.js"
import { originList, trustedOrigins } from "./origins.js"

/**
 * The script-tag entry of `drafts.js`, which the app builder's preview puts before `bridge.js`:
 * `<script defer src=".../drafts.js" data-studio-origin="https://studio.example.com">`. A file of its
 * own, so that a page editing with `bridge.js` alone neither carries it nor waits for drafts.
 */
function start(): void {
  const script = document.currentScript
  if (!(script instanceof HTMLScriptElement) || window.parent === window) return
  followDrafts(trustedOrigins(originList(script.dataset["studioOrigin"]), undefined))
}

start()
