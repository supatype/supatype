// Pins the documents the rich text helpers write, so the empty document and a sentence stay one shape.
import { test } from "node:test"
import assert from "node:assert/strict"
import { dirname, join, resolve } from "node:path"
import { fileURLToPath, pathToFileURL } from "node:url"

const pkgDir = resolve(dirname(fileURLToPath(import.meta.url)), "..")
const { emptyRichTextDocument, richTextIsEmpty, stringToRichTextDocument } = await import(pathToFileURL(join(pkgDir, "dist", "document.js")).href)

const paragraphOf = (text) => ({
  root: {
    type: "root", format: "", indent: 0, version: 1,
    children: [{ type: "paragraph", format: "", indent: 0, version: 1, children: [{ type: "text", text, format: 0, style: "", mode: "normal", detail: 0, version: 1 }] }],
  },
})

test("a sentence is one paragraph of one text node", () => {
  assert.deepEqual(stringToRichTextDocument("Hello"), paragraphOf("Hello"))
})

test("the empty document is one paragraph holding an empty text node", () => {
  assert.deepEqual(emptyRichTextDocument(), paragraphOf(""))
})

test("a document that shows only an image, an embed or a divider is not empty", () => {
  const only = (node) => ({ root: { type: "root", format: "", indent: 0, version: 1, children: [node] } })
  assert.equal(richTextIsEmpty(emptyRichTextDocument()), true)
  assert.equal(richTextIsEmpty(paragraphOf("   ")), true)
  assert.equal(richTextIsEmpty(only({ type: "image", version: 1, src: "/a.png", altText: "A", bucket: "b", path: "a.png" })), false)
  assert.equal(richTextIsEmpty(only({ type: "embed", version: 1, url: "https://vimeo.com/1", provider: "vimeo" })), false)
  assert.equal(richTextIsEmpty(only({ type: "horizontalrule", version: 1 })), false)
})
