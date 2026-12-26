import { describe, expect, it } from "vitest"
import { embedFrameUrl, embedPageUrl, embedProviderOf } from "../src/lexical.js"

describe("embedFrameUrl", () => {
  it.each([
    ["https://www.youtube.com/watch?v=dQw4w9WgXcQ", "youtube", "https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ"],
    ["https://youtu.be/dQw4w9WgXcQ?t=42", "youtube", "https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ"],
    ["https://m.youtube.com/shorts/dQw4w9WgXcQ", "youtube", "https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ"],
    ["https://vimeo.com/76979871", "vimeo", "https://player.vimeo.com/video/76979871"],
    ["https://player.vimeo.com/video/76979871?h=abc123", "vimeo", "https://player.vimeo.com/video/76979871?h=abc123"],
    ["https://vimeo.com/76979871/abcdef1234", "vimeo", "https://player.vimeo.com/video/76979871?h=abcdef1234"],
    ["https://vimeo.com/76979871?h=not-a-hash", "vimeo", "https://player.vimeo.com/video/76979871"],
    ["https://codesandbox.io/s/new-abc12", "codesandbox", "https://codesandbox.io/embed/new-abc12"],
    ["https://codesandbox.io/p/sandbox/abc12", "codesandbox", "https://codesandbox.io/embed/abc12"],
  ])("frames %s on %s's own embed host", (url, provider, frame) => {
    expect(embedFrameUrl(url, provider)).toBe(frame)
  })

  it.each([
    ["https://evil.example/watch?v=dQw4w9WgXcQ", "youtube"],
    ["https://youtube.com.evil.example/watch?v=dQw4w9WgXcQ", "youtube"],
    ["https://www.youtube.com/watch?v=short", "youtube"],
    ["javascript:alert(1)//youtube.com/watch?v=dQw4w9WgXcQ", "youtube"],
    ["https://vimeo.com/channels/staff", "vimeo"],
    ["https://codesandbox.io.evil.example/s/abc", "codesandbox"],
    ["https://www.youtube.com/watch?v=dQw4w9WgXcQ", "twitter"],
    ["not a url", "youtube"],
  ])("frames nothing for %s on %s", (url, provider) => {
    expect(embedFrameUrl(url, provider)).toBeUndefined()
  })
})

describe("embedProviderOf", () => {
  it("names the provider an address is a page of", () => {
    expect(embedProviderOf("https://vimeo.com/76979871")).toBe("vimeo")
  })

  it("names none the allow list leaves out", () => {
    expect(embedProviderOf("https://vimeo.com/76979871", ["youtube"])).toBeUndefined()
    expect(embedProviderOf("https://example.com/video")).toBeUndefined()
  })
})

describe("embedPageUrl", () => {
  it("turns each provider's frame address back into its page, the way a phone opens it", () => {
    expect(embedPageUrl("https://www.youtube-nocookie.com/embed/M7lc1UVf-VE")).toBe("https://www.youtube.com/watch?v=M7lc1UVf-VE")
    expect(embedPageUrl("https://player.vimeo.com/video/76979871")).toBe("https://vimeo.com/76979871")
    expect(embedPageUrl("https://player.vimeo.com/video/76979871?h=abc123")).toBe("https://vimeo.com/76979871/abc123")
    expect(embedPageUrl("https://codesandbox.io/embed/abc-123")).toBe("https://codesandbox.io/s/abc-123")
  })

  it("is the inverse of embedFrameUrl for every page it frames", () => {
    for (const [url, provider] of [
      ["https://youtu.be/M7lc1UVf-VE", "youtube"],
      ["https://vimeo.com/76979871/abc123", "vimeo"],
      ["https://codesandbox.io/p/sandbox/abc-123?file=/x", "codesandbox"],
    ] as const) {
      const frame = embedFrameUrl(url, provider)
      expect(frame === undefined ? undefined : embedFrameUrl(embedPageUrl(frame) ?? "", provider)).toBe(frame)
    }
  })

  it("knows no page for an address that is not a frame it builds", () => {
    for (const src of ["https://evil.example/embed/M7lc1UVf-VE", "https://www.youtube.com/watch?v=M7lc1UVf-VE", "not a url", ""]) {
      expect(embedPageUrl(src)).toBeUndefined()
    }
  })
})
