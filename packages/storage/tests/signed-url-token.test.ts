import { createHmac } from "node:crypto"
import { describe, expect, it, vi } from "vitest"

// The gateway lets a signed URL through with no API key, so its token is all there is to judge the
// request by: it must name the object asked for, be signed by this project, and still be in date.

const SECRET = "storage-signed-url-secret-0123456789"
vi.stubEnv("JWT_SECRET", SECRET)

const { createSignedToken, verifySignedToken } = await import("../src/middleware/signed-urls.js")

function tokenFrom(secret: string, exp: number): string {
  const payload = Buffer.from(JSON.stringify({ b: "docs", p: "a.png", exp })).toString("base64url")
  return `${payload}.${createHmac("sha256", secret).update(payload).digest("base64url")}`
}

const inAnHour = Math.floor(Date.now() / 1000) + 3600

describe("a signed URL's token", () => {
  it("opens the object it was made for", () => {
    expect(verifySignedToken(createSignedToken("docs", "a.png", 60), "docs", "a.png")).not.toBeNull()
  })

  it.each([
    ["expired", tokenFrom(SECRET, Math.floor(Date.now() / 1000) - 60)],
    ["altered", tokenFrom(SECRET, inAnHour).replace(".", "x.")],
    ["from another project", tokenFrom("another-projects-secret-0123456789ab", inAnHour)],
    ["empty", ""],
  ])("is refused when %s", (_why, token) => {
    expect(verifySignedToken(token, "docs", "a.png")).toBeNull()
  })

  it("is refused for another object", () => {
    expect(verifySignedToken(createSignedToken("docs", "a.png", 60), "docs", "b.png")).toBeNull()
  })
})
