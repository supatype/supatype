import { createBridge } from "./bridge.js"
import { richTextBeside } from "./rich-text-loader.js"

/**
 * The script-tag entry: `<script defer src=".../bridge.js" data-studio-origin="https://studio.example.com">`.
 * Reads the Studio origin (several may be space separated) and, optionally, `data-client-url`
 * from its own tag, and starts. The rich text editor is loaded from beside this file. Must be a classic script, since a module has no `currentScript`.
 */
function start(): void {
  const script = document.currentScript
  if (!(script instanceof HTMLScriptElement)) return
  const { studioOrigin, clientUrl } = script.dataset
  const origins = studioOrigin?.split(/\s+/).filter((origin) => origin !== "")
  const richTextUrl = richTextBeside(script.src)
  createBridge({
    ...(richTextUrl !== undefined && { richTextUrl }),
    ...(origins !== undefined && origins.length > 0 && { studioOrigin: origins }),
    ...(clientUrl !== undefined && { clientUrl }),
  })
}

start()
