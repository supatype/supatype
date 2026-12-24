import { describe, expect, it } from "vitest"
import { collectAssetRefs } from "../src/lib/asset-refs.js"

const ref = { bucket: "media", path: "a.png" }
const inline = { type: "image", src: "https://cdn.example.com/a.png", ...ref }

describe("collectAssetRefs", () => {
  it("finds image fields, rich text images and images inside blocks, at any depth", () => {
    const values = {
      hero: ref,
      body: { root: { type: "root", children: [inline] } },
      sections: [{ type: "s", data: { photo: { bucket: "media", path: "b.png" } } }],
    }
    expect(collectAssetRefs(values)).toEqual([ref, { ...ref, src: inline.src }, { bucket: "media", path: "b.png" }])
  })

  it("takes each reference once and ignores what is not one", () => {
    expect(collectAssetRefs({ a: ref, b: ref, c: { bucket: "", path: "x" }, d: { bucket: "m" }, e: "media/a.png", f: null })).toEqual([ref])
  })

  it("stops at a limit, so a huge value cannot hold the tab", () => {
    const many = Array.from({ length: 500 }, (_, i) => ({ bucket: "m", path: `${String(i)}.png` }))
    expect(collectAssetRefs(many)).toHaveLength(200)
  })
})
