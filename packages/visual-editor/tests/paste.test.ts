// @vitest-environment jsdom
import { $createParagraphNode, $getRoot, createEditor, PASTE_COMMAND } from "lexical"
import { EDITOR_NODES } from "@supatype/editor"
import { describe, expect, it } from "vitest"
import { registerSafePaste, sanitizePastedHtml } from "../src/rich-text/paste.js"

const clean = (html: string): string => sanitizePastedHtml(html).body.innerHTML

describe("sanitizePastedHtml", () => {
  it("keeps the allowlisted elements", () => {
    const html = "<h2>T</h2><p>a <strong>b</strong> <em>c</em> <u>d</u> <s>e</s> <code>f</code><br>g</p><ul><li>x</li></ul><ol><li>y</li></ol><blockquote>q</blockquote>"
    expect(clean(html)).toBe(html)
  })

  it("drops scripts, styles, frames and their content", () => {
    expect(clean("<p>a</p><script>alert(1)</script><style>p{}</style><iframe src=x>hi</iframe><object data=x></object>")).toBe("<p>a</p>")
  })

  it("strips every attribute but a safe href on a link", () => {
    expect(clean('<p onclick="x()" style="color:red" class="c" id="i">a</p>')).toBe("<p>a</p>")
    expect(clean('<a href="https://example.com/x" onclick="x()" target="_blank">go</a>')).toBe('<a href="https://example.com/x">go</a>')
  })

  it("drops a link whose address is not safe, and keeps its text", () => {
    expect(clean('<a href="javascript:alert(1)">bad</a>')).toBe("bad")
    expect(clean('<a href=" JaVaScRiPt:alert(1)">bad</a>')).toBe("bad")
    expect(clean('<a href="data:text/html,x"><b>bad</b></a>')).toBe("<b>bad</b>")
  })

  it("unwraps elements it does not allow, keeping their text, and turns a div into a paragraph", () => {
    expect(clean("<span style=x>a</span><font>b</font>")).toBe("ab")
    expect(clean("<div>one</div><div>two</div>")).toBe("<p>one</p><p>two</p>")
  })

  it("never loads an image or runs an event handler while parsing", () => {
    const parsed = sanitizePastedHtml('<img src="https://tracker.test/x.png" onerror="window.hit=1"><p>ok</p>')
    expect(parsed.body.innerHTML).toBe("<p>ok</p>")
    expect(Reflect.get(window, "hit")).toBeUndefined()
  })
})

function pasteEvent(html: string): InputEvent {
  const event = new InputEvent("paste", { cancelable: true })
  Object.defineProperty(event, "clipboardData", { value: { getData: (type: string) => (type === "text/html" ? html : "") } })
  return event
}

describe("registerSafePaste", () => {
  function editorInPage(): ReturnType<typeof createEditor> {
    const editor = createEditor({ nodes: [...EDITOR_NODES], onError: (error) => { throw error } })
    editor.setRootElement(document.body.appendChild(document.createElement("div")))
    editor.update(() => { const line = $createParagraphNode(); $getRoot().clear().append(line); line.select() }, { discrete: true })
    registerSafePaste(editor)
    return editor
  }

  it("inserts the allowlisted part of pasted HTML and nothing hostile", async () => {
    const editor = editorInPage()
    const event = pasteEvent('<p>hello <b>bold</b></p><script>window.hit = 1</script><a href="javascript:x()">bad</a><img src=x onerror="window.hit=1">')
    editor.dispatchCommand(PASTE_COMMAND, event)
    await new Promise((resolve) => setTimeout(resolve, 0))
    const json = JSON.stringify(editor.getEditorState().toJSON())
    expect(event.defaultPrevented).toBe(true)
    expect(json).toContain("hello ")
    expect(json).toContain("bold")
    expect(json).toContain("bad")
    expect(json).not.toMatch(/javascript|script|hit|image|onerror/)
  })

  it("leaves a paste with no HTML to the editor", () => {
    const editor = editorInPage()
    const event = pasteEvent("")
    expect(editor.dispatchCommand(PASTE_COMMAND, event)).toBe(false)
    expect(event.defaultPrevented).toBe(false)
  })
})
