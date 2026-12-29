/**
 * A malformed Host header or request target used to throw from `new URL` before the route handler's
 * error boundary, which could take down the request or the process. It must yield null so the
 * server answers 400.
 */
import { describe, expect, it, vi } from "vitest"

vi.stubEnv("JWT_SECRET", "request-url-test-secret-at-least-32-chars")
vi.mock("../src/db.js", () => ({
  ensureSchema: vi.fn(),
  getBucket: vi.fn(),
  touchObject: vi.fn(),
  readVerdict: vi.fn(),
}))
vi.mock("../src/object-store.js", () => ({ getObject: vi.fn(), objectKey: (name: string) => name }))

const { requestUrl } = await import("../src/server.js")

describe("requestUrl", () => {
  it("resolves the request target against a valid Host header", () => {
    const url = requestUrl("/object/public/b/x?token=1", "example.com:8080")
    expect(url?.host).toBe("example.com:8080")
    expect(url?.pathname).toBe("/object/public/b/x")
    expect(url?.searchParams.get("token")).toBe("1")
  })

  it("falls back to localhost when Host is absent", () => {
    expect(requestUrl("/health", undefined)?.host).toBe("localhost")
  })

  it.each(["[", "evil host", "example.com:notaport", "example.com:99999", ""])(
    "returns null for malformed Host header %j",
    (host) => {
      expect(requestUrl("/object/public/b/x", host)).toBeNull()
    },
  )

  it("returns null for an unparseable request target", () => {
    expect(requestUrl("http://[", "example.com")).toBeNull()
  })
})
