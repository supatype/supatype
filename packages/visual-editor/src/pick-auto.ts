import { originList, trustedOrigins } from "./origins.js"
import { listenForPicks } from "./pick.js"

/**
 * The script-tag entry of `pick.js`, which the app builder's preview puts first in a page:
 * `<script defer src=".../pick.js" data-pick-origin="https://studio.example.com">`. The attribute is
 * not the bridge's, so that an app's own code looking for a bridge tag does not take this for one.
 */
function start(): void {
  const script = document.currentScript
  if (!(script instanceof HTMLScriptElement) || window.parent === window) return
  listenForPicks(trustedOrigins(originList(script.dataset["pickOrigin"]), undefined))
}

start()
