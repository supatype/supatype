import { describe, expect, it } from "vitest"
import { linkedImageSrc, safeImageSrc } from "../src/lexical.js"

describe("safeImageSrc", () => {
  it.each([
    ["https://images.unsplash.com/photo-1.jpg", "https://images.unsplash.com/photo-1.jpg"],
    ["http://x.test/a.png", "http://x.test/a.png"],
    ["/storage/v1/object/public/b/a.png", "/storage/v1/object/public/b/a.png"],
    ["a.png", "a.png"],
    ["  https://x.test/a.png\n", "https://x.test/a.png"],
  ])("keeps %j", (url, src) => {
    expect(safeImageSrc(url)).toBe(src)
  })

  it.each([
    ["data:image/png;base64,AAAA"],
    ["javascript:alert(1)"],
    ["java\tscript:alert(1)"],
    ["//other.site/a.png"],
    ["/\\other.site/a.png"],
    ["\\\\other.site/a.png"],
    [" //other.site/a.png"],
    ["ftp://x.test/a.png"],
    [""],
  ])("refuses %j", (url) => {
    expect(safeImageSrc(url)).toBeUndefined()
  })

  it("holds an absolute address to the listed hosts, in any case", () => {
    const hosts = ["Images.Unsplash.com "]
    expect(safeImageSrc("https://images.unsplash.com/photo-1.jpg", hosts)).toBe("https://images.unsplash.com/photo-1.jpg")
    expect(safeImageSrc("https://IMAGES.unsplash.com/photo-1.jpg", hosts)).toBe("https://IMAGES.unsplash.com/photo-1.jpg")
    expect(safeImageSrc("https://evil.test/photo-1.jpg", hosts)).toBeUndefined()
    expect(safeImageSrc("https://images.unsplash.com.evil.test/a.jpg", hosts)).toBeUndefined()
    expect(safeImageSrc("https://user@evil.test/images.unsplash.com", hosts)).toBeUndefined()
  })

  it("keeps a path whatever the list says, and refuses every absolute address for an empty list", () => {
    expect(safeImageSrc("/b/a.png", [])).toBe("/b/a.png")
    expect(safeImageSrc("https://images.unsplash.com/a.jpg", [])).toBeUndefined()
  })
})

describe("linkedImageSrc", () => {
  const hosts = ["images.unsplash.com"]

  it("takes an https address on a listed host", () => {
    expect(linkedImageSrc(" https://images.unsplash.com/photo-1.jpg ", hosts)).toBe("https://images.unsplash.com/photo-1.jpg")
  })

  it.each([
    ["http://images.unsplash.com/photo-1.jpg"],
    ["/photo-1.jpg"],
    ["https://evil.test/photo-1.jpg"],
    ["//images.unsplash.com/photo-1.jpg"],
  ])("refuses %j", (url) => {
    expect(linkedImageSrc(url, hosts)).toBeUndefined()
  })
})
