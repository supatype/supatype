// The embed: inserted from the slash menu by pasting a link to an allowed provider, and saved as an
// `embed` node holding the link and the provider. The editor shows the link as text and never frames it.
import { test } from "node:test"
import assert from "node:assert/strict"
import { act, lexicalOf, mount, settle, typeInEditor } from "./dom.mjs"

const { KEY_ENTER_COMMAND } = await import("lexical")

const dialog = () => document.querySelector("[role=dialog]")
const button = (root, text) => [...root.querySelectorAll("button")].find((b) => b.textContent === text)
const options = () => [...document.querySelectorAll("[role=listbox] [role=option]")].map((o) => o.textContent)
const savedEmbeds = (saved) => saved.at(-1)?.root.children.filter((node) => node.type === "embed") ?? []

async function click(element) {
  await act(async () => { element.click() })
  await settle()
}

async function type(input, value) {
  const setValue = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value").set
  await act(async () => {
    setValue.call(input, value)
    input.dispatchEvent(new window.Event("input", { bubbles: true }))
  })
}

async function openEmbedDialog(editor) {
  await typeInEditor(editor, "/embed")
  await act(async () => { editor.dispatchCommand(KEY_ENTER_COMMAND, new window.KeyboardEvent("keydown")) })
  await settle()
}

test("a YouTube link is inserted as an embed, shown as text and never framed", async () => {
  const saved = []
  const { host, unmount } = await mount({ onChange: (json) => saved.push(json) })
  await openEmbedDialog(lexicalOf(host))
  assert.equal(button(dialog(), "Insert").disabled, true, "no link yet")
  await type(document.querySelector("#su-richtext-embed-url"), " https://youtu.be/M7lc1UVf-VE ")
  await click(button(dialog(), "Insert"))
  await settle()
  assert.deepEqual(savedEmbeds(saved), [{ type: "embed", version: 1, url: "https://youtu.be/M7lc1UVf-VE", provider: "youtube" }])
  assert.deepEqual(saved.at(-1).root.children.map((node) => node.type), ["embed", "paragraph"], "the embed takes the line, and a line follows")
  assert.equal(dialog(), null)
  assert.equal(host.querySelector("iframe"), null)
  assert.match(host.querySelector("[role=figure]")?.textContent ?? "", /YouTube.*youtu\.be\/M7lc1UVf-VE/)
  await unmount()
})

test("a link to a site that is not allowed cannot be inserted", async () => {
  const { host, unmount } = await mount({ embedProviders: ["vimeo"] })
  await openEmbedDialog(lexicalOf(host))
  assert.match(dialog().textContent, /Paste a link to a page on Vimeo\./)
  await type(document.querySelector("#su-richtext-embed-url"), "https://www.youtube.com/watch?v=M7lc1UVf-VE")
  assert.equal(button(dialog(), "Insert").disabled, true, "YouTube is left out")
  await type(document.querySelector("#su-richtext-embed-url"), "https://evil.example/vimeo.com/1")
  assert.equal(button(dialog(), "Insert").disabled, true, "only Vimeo's own host")
  await type(document.querySelector("#su-richtext-embed-url"), "https://vimeo.com/76979871")
  assert.equal(button(dialog(), "Insert").disabled, false)
  await unmount()
})

test("an editor allowed no providers offers no Embed", async () => {
  const { host, unmount } = await mount({ embedProviders: [] })
  await typeInEditor(lexicalOf(host), "/embe")
  assert.deepEqual(options(), [])
  await unmount()
})

test("a saved embed from a provider the editor does not know is shown and kept", async () => {
  const saved = []
  const value = {
    root: {
      type: "root", version: 1, format: "", indent: 0, direction: null,
      children: [{ type: "embed", version: 1, url: "https://example.com/talk", provider: "slideshare" }],
    },
  }
  const { host, unmount } = await mount({ value, onChange: (json) => saved.push(json) })
  assert.match(host.querySelector("[role=figure]")?.textContent ?? "", /slideshare.*example\.com\/talk/)
  assert.deepEqual(saved, [], "loading is not an edit")
  await unmount()
})

const { $createNodeSelection, $getRoot, $setSelection } = await import("lexical")
const youtubeEmbed = (extra = {}) => ({ type: "embed", version: 1, url: "https://youtu.be/M7lc1UVf-VE", provider: "youtube", ...extra })
const docOf = (...children) => ({ root: { type: "root", version: 1, format: "", indent: 0, direction: null, children } })
const toolButton = (host, label) => host.querySelector(`[role=toolbar] button[aria-label='${label}']`)

test("an embed is inserted with the caption typed in the dialog", async () => {
  const saved = []
  const { host, unmount } = await mount({ onChange: (json) => saved.push(json) })
  await openEmbedDialog(lexicalOf(host))
  await type(document.querySelector("#su-richtext-embed-url"), "https://youtu.be/M7lc1UVf-VE")
  await type(document.querySelector("#su-richtext-embed-caption"), "  The launch talk  ")
  await click(button(dialog(), "Insert"))
  assert.deepEqual(savedEmbeds(saved), [youtubeEmbed({ caption: "The launch talk" })])
  assert.match(host.querySelector("[role=figure]")?.textContent ?? "", /The launch talk/)
  await unmount()
})

/** Selects the document's first block on its own, as a click on an embed does. */
async function selectFirst(host) {
  const editor = lexicalOf(host)
  await act(async () => {
    editor.focus()
    editor.update(() => {
      const selection = $createNodeSelection()
      selection.add($getRoot().getFirstChild().getKey())
      $setSelection(selection)
    })
  })
  await settle()
}

test("a selected embed's caption is changed and cleared from the toolbar", async () => {
  const saved = []
  const { host, unmount } = await mount({ value: docOf(youtubeEmbed()), onChange: (json) => saved.push(json) })
  assert.equal(toolButton(host, "Caption"), null, "no Caption button until an embed is selected")
  await selectFirst(host)
  await click(toolButton(host, "Caption"))
  await type(document.querySelector("#su-richtext-embed-caption-edit"), "A short talk")
  await click(button(dialog(), "Save"))
  assert.deepEqual(savedEmbeds(saved), [youtubeEmbed({ caption: "A short talk" })])
  await selectFirst(host)
  await click(toolButton(host, "Caption"))
  assert.equal(document.querySelector("#su-richtext-embed-caption-edit").value, "A short talk")
  await type(document.querySelector("#su-richtext-embed-caption-edit"), "   ")
  await click(button(dialog(), "Save"))
  assert.deepEqual(savedEmbeds(saved), [youtubeEmbed()], "a blank caption is removed, not saved empty")
  await unmount()
})

test("a saved caption is shown and kept, and loading it is not an edit", async () => {
  const saved = []
  const { host, unmount } = await mount({ value: docOf(youtubeEmbed({ caption: "Kept" })), onChange: (json) => saved.push(json) })
  assert.match(host.querySelector("[role=figure]")?.textContent ?? "", /Kept/)
  assert.deepEqual(saved, [])
  const editor = lexicalOf(host)
  assert.deepEqual(editor.getEditorState().toJSON().root.children, [youtubeEmbed({ caption: "Kept" })])
  await unmount()
})
