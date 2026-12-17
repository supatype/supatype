// @vitest-environment jsdom
import React, { act } from "react"
import { createRoot, type Root } from "react-dom/client"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { useCopyToClipboard } from "../src/hooks/useCopyToClipboard.js"

function CopyButton({ text }: { text: string }): React.ReactElement {
  const { copied, copy } = useCopyToClipboard()
  return (
    <button type="button" onClick={() => copy(text)}>
      {copied ? "Copied" : "Copy"}
    </button>
  )
}

let host: HTMLDivElement
let root: Root

beforeEach(() => {
  host = document.createElement("div")
  document.body.appendChild(host)
  root = createRoot(host)
  globalThis.IS_REACT_ACT_ENVIRONMENT = true
})

afterEach(() => {
  act(() => {
    root.unmount()
  })
  host.remove()
})

describe("useCopyToClipboard", () => {
  it("falls back to execCommand without navigator.clipboard on an insecure origin", async () => {
    Object.defineProperty(window.navigator, "clipboard", { configurable: true, value: undefined })
    const execCommand = vi.fn(() => true)
    Object.defineProperty(document, "execCommand", { configurable: true, value: execCommand })
    await act(async () => {
      root.render(<CopyButton text="copy-me" />)
    })
    const button = host.querySelector("button")
    await act(async () => {
      button?.dispatchEvent(new MouseEvent("click", { bubbles: true }))
      await Promise.resolve()
    })
    expect(execCommand).toHaveBeenCalledWith("copy")
    expect(button?.textContent).toBe("Copied")
  })
})
