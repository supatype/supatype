// Mounts the built RichTextEditor in jsdom and checks what changes after mount.
import { test } from "node:test"
import assert from "node:assert/strict"
import { act, lexicalOf, mount, settle } from "./dom.mjs"

const surface = (host) => host.querySelector(".su-richtext-editable")

test("the editor follows `editable` after mount, not only at it", async () => {
  const { host, render, unmount } = await mount({ editable: false })
  assert.equal(surface(host)?.getAttribute("contenteditable"), "false")

  await render({ editable: true })
  assert.equal(surface(host)?.getAttribute("contenteditable"), "true")
  const titles = [...host.querySelectorAll(".su-richtext-toolbar button")].map((b) => b.getAttribute("title"))
  assert.deepEqual(titles, [
    "Bold", "Italic", "Underline", "Strikethrough", "Heading 1", "Heading 2", "Heading 3", "Paragraph", "Bullet list", "Numbered list",
    "Quote", "Code block", "Table", "Embed", "Divider", "Block actions",
  ])

  await render({ editable: false })
  assert.equal(surface(host)?.getAttribute("contenteditable"), "false")
  assert.equal(host.querySelector(".su-richtext-toolbar"), null)
  await unmount()
})

const titlesOf = (host) => [...host.querySelectorAll(".su-richtext-toolbar button")].map((b) => b.getAttribute("title"))

test("the toolbar offers Image and Embed only when the slash menu does", async () => {
  const { host, render, unmount } = await mount({ imageHosts: ["images.unsplash.com"], embedProviders: [] })
  assert.equal(titlesOf(host).includes("Image"), true, "an editor that can link images offers Image")
  assert.equal(titlesOf(host).includes("Embed"), false, "an editor with no providers offers no Embed")
  await render({})
  assert.equal(titlesOf(host).includes("Image"), false, "an editor with nowhere to get images offers no Image")
  await unmount()
})

test("the toolbar's insert buttons add their block", async () => {
  const saved = []
  const { host, unmount } = await mount({ onChange: (json) => saved.push(json) })
  const editor = lexicalOf(host)
  await act(async () => { editor.focus() })
  await settle()
  for (const title of ["Divider", "Table"]) {
    await act(async () => { host.querySelector(`.su-richtext-toolbar button[title='${title}']`).click() })
    await settle()
  }
  const types = saved.at(-1).root.children.map((node) => node.type)
  assert.equal(types.includes("horizontalrule"), true, `no divider in ${types.join(", ")}`)
  assert.equal(types.includes("table"), true, `no table in ${types.join(", ")}`)
  await unmount()
})
