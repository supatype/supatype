// Mounts the built RichTextEditor in jsdom and checks what changes after mount.
import { test } from "node:test"
import assert from "node:assert/strict"
import { mount } from "./dom.mjs"

const surface = (host) => host.querySelector(".su-richtext-editable")

test("the editor follows `editable` after mount, not only at it", async () => {
  const { host, render, unmount } = await mount({ editable: false })
  assert.equal(surface(host)?.getAttribute("contenteditable"), "false")

  await render({ editable: true })
  assert.equal(surface(host)?.getAttribute("contenteditable"), "true")
  const titles = [...host.querySelectorAll(".su-richtext-toolbar button")].map((b) => b.getAttribute("title"))
  assert.deepEqual(titles, ["Bold", "Italic", "Underline", "Strikethrough", "Heading 1", "Heading 2", "Heading 3", "Paragraph", "Bullet list", "Numbered list", "Block actions"])

  await render({ editable: false })
  assert.equal(surface(host)?.getAttribute("contenteditable"), "false")
  assert.equal(host.querySelector(".su-richtext-toolbar"), null)
  await unmount()
})
