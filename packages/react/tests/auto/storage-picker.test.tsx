// @vitest-environment jsdom
import React from "react"
import { describe, expect, it } from "vitest"
import { ImageInput } from "../../src/auto/inputs/ImageInput.js"
import { useFieldUpload } from "../../src/auto/inputs/hooks/use-field-upload.js"
import { advance, button, click, elementOf, inputProps, isolateEachTest, settle, showInput, testField, type, type Answer } from "./support.js"

/**
 * The image picker reads a folder a page at a time and loads more on request, and its search box
 * asks the server. It read one page and stopped, so in a bigger folder the rest of the files were
 * neither listed nor found.
 *
 * The stub answers like packages/storage's list route: `limit` (100 when absent) and `offset`.
 */

isolateEachTest()

const IMAGES = Array.from({ length: 250 }, (_, i) => ({
  id: `i${i + 1}`,
  bucket_id: "images",
  name: `img-${String(i + 1).padStart(3, "0")}.png`,
  owner: null,
  metadata: { size: 1, mimetype: "image/png" },
  created_at: "2026-10-19T10:00:00Z",
  updated_at: "2026-10-19T10:00:00Z",
  last_accessed_at: "2026-10-19T10:00:00Z",
  size: 1,
  mimetype: "image/png",
}))

/** The offset and search text of every list request the picker has sent. */
interface Requests {
  offsets: number[]
  searches: string[]
}

function listing(sent: Requests): Answer {
  return ({ url }, init) => {
    if (!url.pathname.includes("/storage/v1/object/list/images")) return null
    const body: unknown = JSON.parse(String(init?.body ?? "{}"))
    const at = typeof body === "object" && body !== null ? body : {}
    const offset = "offset" in at && typeof at.offset === "number" ? at.offset : 0
    const limit = "limit" in at && typeof at.limit === "number" ? at.limit : 100
    const search = "search" in at && typeof at.search === "string" ? at.search : ""
    sent.offsets.push(offset)
    sent.searches.push(search)
    const matching = IMAGES.filter((o) => o.name.toLowerCase().includes(search.toLowerCase()))
    return Response.json(matching.slice(offset, offset + limit), { headers: { "X-Total-Count": String(matching.length) } })
  }
}

const IMAGE_FIELD = testField({ name: "cover", widget: "image", options: { bucket: "images" } })

async function openPicker(): Promise<Requests> {
  const sent: Requests = { offsets: [], searches: [] }
  const { container } = await showInput(<ImageInput {...inputProps(IMAGE_FIELD)} />, { rules: [listing(sent)] })
  await click(button(container, "Select from bucket"))
  return sent
}

const images = (): number =>
  new Set(Array.from(document.body.querySelectorAll("img")).map((i) => i.getAttribute("alt") ?? "").filter((a) => a.startsWith("img-"))).size

describe("searching the folder in the image picker", () => {
  it("asks the server and shows the total", async () => {
    const sent = await openPicker()
    expect(document.body.textContent).toContain("100 of 250")
    await type(elementOf(document.body, "input[type=search]", HTMLInputElement), "img-250")
    await advance(400, 1)
    await settle()
    expect(sent.searches.at(-1)).toBe("img-250")
    expect(images()).toBe(1)
  })
})

describe("the thumbnails in the image picker", () => {
  it("load lazily and decode off the main thread, so a folder of a hundred does not fetch them all at once", async () => {
    await openPicker()
    const thumbs = Array.from(document.body.querySelectorAll("img")).filter((i) => (i.getAttribute("alt") ?? "").startsWith("img-"))
    expect(thumbs.length).toBeGreaterThan(0)
    expect(thumbs.every((i) => i.getAttribute("loading") === "lazy" && i.getAttribute("decoding") === "async")).toBe(true)
  })
})

describe("a folder with more files than one page", () => {
  it("lists the rest in the image picker on request", async () => {
    const sent = await openPicker()
    expect(images()).toBeLessThan(250)
    await click(button(document.body, "Load more"))
    await click(button(document.body, "Load more"))
    expect(sent.offsets.at(-1)).toBe(200)
    expect(images()).toBe(250)
  })
})

describe("the upload a field starts", () => {
  it("is the same function on every drawing, so what holds it does not redraw for nothing", async () => {
    const seen: Array<(file: File) => Promise<void>> = []
    function Probe(): React.ReactElement {
      const [n, setN] = React.useState(1)
      const { upload } = useFieldUpload({ directory: "d", bucket: "b" }, () => { void n })
      seen.push(upload)
      return <button onClick={() => setN(n + 1)}>again</button>
    }
    const { container } = await showInput(<Probe />)
    await click(button(container, "again"))
    expect(seen.length).toBeGreaterThan(1)
    expect(new Set(seen).size).toBe(1)
  })
})
