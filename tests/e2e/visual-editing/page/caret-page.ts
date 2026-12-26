import { createElement, useEffect, useState, type ReactElement } from "react"
import { createRoot } from "react-dom/client"
import { flushSync } from "react-dom"
import { TextEditing } from "../../../../packages/visual-editor/src/text.js"

/** What the stub Studio does with a typed text: after `echoDelay` ms it sends the same text back, as the live preview does. */
interface Stub {
  echoDelay: number
  sent: string[]
  echoes: number
}

declare global {
  interface Window {
    stub: Stub
    stop: () => void
  }
}

window.stub = { echoDelay: 20, sent: [], echoes: 0 }
let echo: (text: string) => void = () => undefined

/** A heading rendered by React from state, as a marketing site renders it from the live record. */
function Heading(): ReactElement {
  const [text, setText] = useState("Hello")
  useEffect(() => {
    echo = (next) => flushSync(() => setText(next))
  }, [])
  return createElement("h1", { "data-supatype-field": "title", id: "title" }, text)
}

const editing = new TextEditing((_field, text) => {
  window.stub.sent.push(text)
  setTimeout(() => {
    window.stub.echoes += 1
    echo(text)
  }, window.stub.echoDelay)
})
// The editor syncs on every page change; this stub does the same.
new MutationObserver(() => editing.sync()).observe(document.body, { childList: true, subtree: true })
window.stop = () => editing.destroy()
createRoot(document.getElementById("root") ?? document.body).render(createElement(Heading))
