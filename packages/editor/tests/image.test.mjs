// The image: inserted from the slash menu by uploading a file or picking a stored image, with alt
// text required, and saved as an `image` node holding the asset reference, never a data URL.
import { test } from "node:test"
import assert from "node:assert/strict"
import { act, lexicalOf, mount, settle, typeInEditor } from "./dom.mjs"

const React = await import("react")
const { $createNodeSelection, $getRoot, $setSelection, KEY_ENTER_COMMAND } = await import("lexical")

const STORED = { src: "https://project.example.com/storage/v1/object/public/images/a.jpg", bucket: "images", path: "a.jpg", width: 640, height: 480 }

/** A picker that offers one image, `asset`, behind a button. */
function pickerOf(asset) {
  return ({ onPick }) => React.createElement("button", { type: "button", onClick: () => onPick(asset) }, "Pick the stored image")
}

const dialog = () => document.querySelector("[role=dialog]")
const button = (root, text) => [...root.querySelectorAll("button")].find((b) => b.textContent === text)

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

async function openImageDialog(editor) {
  await typeInEditor(editor, "/image")
  await act(async () => { editor.dispatchCommand(KEY_ENTER_COMMAND, new window.KeyboardEvent("keydown")) })
  await settle()
}

const savedImages = (saved) => saved.at(-1)?.root.children.filter((node) => node.type === "image") ?? []

test("an editor given nowhere to get images offers no Image", async () => {
  const { host, unmount } = await mount({})
  await typeInEditor(lexicalOf(host), "/ima")
  assert.deepEqual([...document.querySelectorAll("[role=listbox] [role=option]")].map((o) => o.textContent), [])
  await unmount()
})

test("picking a stored image and giving alt text inserts it with its asset reference", async () => {
  const saved = []
  const { host, unmount } = await mount({ onChange: (json) => saved.push(json), images: { Picker: pickerOf(STORED) } })
  await openImageDialog(lexicalOf(host))
  assert.equal(button(dialog(), "Insert").disabled, true, "nothing chosen yet")
  await click(button(dialog(), "Choose a stored image"))
  await click(button(document.body, "Pick the stored image"))
  assert.equal(button(dialog(), "Insert").disabled, true, "alt text is required")
  await type(document.querySelector("#su-richtext-image-alt"), "A red door")
  await click(button(dialog(), "Insert"))
  await settle()
  assert.deepEqual(savedImages(saved), [{ type: "image", version: 1, altText: "A red door", ...STORED }])
  assert.deepEqual(saved.at(-1).root.children.map((node) => node.type), ["image", "paragraph"], "the image takes the line, and a line follows")
  assert.equal(dialog(), null)
  assert.equal(host.querySelector("img")?.getAttribute("alt"), "A red door")
  await unmount()
})

test("an uploaded file becomes the stored image the upload returns", async () => {
  const saved = []
  const uploads = []
  const upload = async (file) => { uploads.push(file.name); return { ...STORED, path: `uploads/${file.name}` } }
  const { host, unmount } = await mount({ onChange: (json) => saved.push(json), images: { upload } })
  await openImageDialog(lexicalOf(host))
  const input = dialog().querySelector("input[type=file]")
  const file = new window.File(["x"], "door.jpg", { type: "image/jpeg" })
  Object.defineProperty(input, "files", { value: [file] })
  await act(async () => { input.dispatchEvent(new window.Event("change", { bubbles: true })) })
  await settle()
  await type(document.querySelector("#su-richtext-image-alt"), "A door")
  await click(button(dialog(), "Insert"))
  await settle()
  assert.deepEqual(uploads, ["door.jpg"])
  assert.equal(savedImages(saved)[0]?.path, "uploads/door.jpg")
  await unmount()
})

test("a refused upload says why and inserts nothing", async () => {
  const upload = async () => { throw new Error("The bucket is full.") }
  const { host, unmount } = await mount({ images: { upload } })
  await openImageDialog(lexicalOf(host))
  const input = dialog().querySelector("input[type=file]")
  Object.defineProperty(input, "files", { value: [new window.File(["x"], "a.jpg", { type: "image/jpeg" })] })
  await act(async () => { input.dispatchEvent(new window.Event("change", { bubbles: true })) })
  await settle()
  assert.match(dialog().textContent, /The bucket is full\./)
  assert.equal(button(dialog(), "Insert").disabled, true)
  await unmount()
})

test("a data URL is refused: the document never holds an image inside itself", async () => {
  const { host, unmount } = await mount({ images: { Picker: pickerOf({ ...STORED, src: "data:image/png;base64,AAAA" }) } })
  await openImageDialog(lexicalOf(host))
  await click(button(dialog(), "Choose a stored image"))
  await click(button(document.body, "Pick the stored image"))
  await type(document.querySelector("#su-richtext-image-alt"), "Sneaky")
  assert.equal(button(dialog(), "Insert").disabled, true)
  assert.match(dialog().textContent, /not one a page can load/)
  await unmount()
})

test("the toolbar's Alt button changes a selected image's alt text", async () => {
  const saved = []
  const document_ = { root: { type: "root", version: 1, direction: null, format: "", indent: 0, children: [{ type: "image", version: 1, altText: "Old words", ...STORED }] } }
  const { host, unmount } = await mount({ value: document_, onChange: (json) => saved.push(json) })
  const editor = lexicalOf(host)
  await act(async () => {
    editor.update(() => {
      const selection = $createNodeSelection()
      selection.add($getRoot().getFirstChild().getKey())
      $setSelection(selection)
    })
  })
  await settle()
  await click(host.querySelector("button[title='Alt text'], button[aria-label='Alt text']"))
  await type(document.querySelector("#su-richtext-image-alt-edit"), "New words")
  await click(button(dialog(), "Save"))
  assert.equal(savedImages(saved)[0]?.altText, "New words")
  await unmount()
})

test("an image picked with no size is measured and its size saved", async () => {
  const saved = []
  const RealImage = globalThis.Image
  globalThis.Image = class {
    set src(_value) {
      setTimeout(() => { this.naturalWidth = 300; this.naturalHeight = 200; this.onload?.() }, 0)
    }
  }
  try {
    const { src, bucket, path } = STORED
    const { host, unmount } = await mount({ onChange: (json) => saved.push(json), images: { Picker: pickerOf({ src, bucket, path }) } })
    await openImageDialog(lexicalOf(host))
    await click(button(dialog(), "Choose a stored image"))
    await click(button(document.body, "Pick the stored image"))
    await type(document.querySelector("#su-richtext-image-alt"), "Sized")
    await click(button(dialog(), "Insert"))
    await settle()
    const [image] = savedImages(saved)
    assert.deepEqual([image?.width, image?.height], [300, 200])
    await unmount()
  } finally {
    globalThis.Image = RealImage
  }
})
