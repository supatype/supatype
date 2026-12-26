import { createServer, type Server } from "node:http"
import { SITE } from "./ports.js"

/** A block node, a paragraph or a whole document, as Studio stores it. */
export type Json = Record<string, unknown>

const text = (words: string): Json => ({ type: "text", version: 1, text: words, format: 0, style: "", mode: "normal", detail: 0 })
export const paragraph = (words: string): Json => ({ type: "paragraph", version: 1, format: "", indent: 0, direction: null, textFormat: 0, textStyle: "", children: [text(words)] })
export const block = (type: string, data: Json): Json => ({ type: "supatype-block", version: 1, block: { type, data } })
export const doc = (...children: Json[]): Json => ({ root: { type: "root", version: 1, format: "", indent: 0, direction: null, children } })

/** The record the stub Studio edits: a prose block with its own rich text, a hero with plain text, and an article with a callout in it. */
export const FIXTURE: Json = {
  title: { en: "Visual editing" },
  summary: "A page edited in place.",
  body: [{ type: "prose", data: { body: { en: doc(paragraph("Prose inside a block.")) } } }, { type: "hero", data: { heading: { en: "Hero heading" }, subheading: { en: "Hero lede" } } }],
  article: doc(paragraph("Article opening line."), block("callout", { tone: "info", text: { en: "A callout the site draws" } }), paragraph("Closing paragraph.")),
}

/** The block the stub adds when the page asks for the default one, as Studio adds its first text block: with nothing in it. */
const ADDED: Json = { type: "prose", data: {} }

/**
 * The stub Studio: it frames the page, keeps every message the page sends, and answers what is typed
 * into the article, and a request for the default block, the way the real live preview does, by
 * sending the record back. A block it adds it also selects, as Studio does.
 */
const STUB = `<!doctype html>
<title>Stub Studio</title>
<body style="margin:0">
<iframe id="page" src="${SITE}/preview/test" style="width:1100px;height:720px;border:0"></iframe>
<script>
  const frame = document.getElementById("page")
  window.log = []
  window.record = ${JSON.stringify(FIXTURE)}
  window.send = (message) => frame.contentWindow.postMessage(message, "*")
  window.sendLive = () => window.send({ type: "supatype:live-preview", v: 1, model: "Page", data: window.record, locale: "en", defaultLocale: "en" })
  window.edit = (on) => window.send({ type: "supatype:edit", v: 1, on })
  addEventListener("message", (event) => {
    if (event.source !== frame.contentWindow) return
    window.log.push(event.data)
    const { type, field, value } = event.data
    if (type === "supatype:insert-at" && event.data.default === true) {
      window.record = { ...window.record, body: [...window.record.body, ${JSON.stringify(ADDED)}] }
      setTimeout(() => window.send({ type: "supatype:select", v: 1, field, path: event.data.at }), 30)
    } else if (type === "supatype:field-input" && field === "article") window.record = { ...window.record, article: value }
    else return
    setTimeout(window.sendLive, 20)
  })
</script>`

export function serve(port: number): Promise<Server> {
  const server = createServer((_request, response) => {
    response.writeHead(200, { "content-type": "text/html; charset=utf-8" })
    response.end(STUB)
  })
  return new Promise((resolve) => server.listen(port, "127.0.0.1", () => resolve(server)))
}
