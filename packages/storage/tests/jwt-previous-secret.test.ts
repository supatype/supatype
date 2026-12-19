import { createHmac } from "node:crypto"
import { describe, expect, it, vi } from "vitest"

// After a rotation JWT_SECRET_PREVIOUS ("<unix expiry>:<secret>") keeps bearer tokens and signed URLs
// made with the replaced secret valid until the expiry, and refuses them from it.

const NEW = "storage-rotation-new-secret-0123456789"
const OLD = "storage-rotation-old-secret-0123456789"
const EXPIRY_S = 2_000_000_000
vi.stubEnv("JWT_SECRET", NEW)
vi.stubEnv("JWT_SECRET_PREVIOUS", `${EXPIRY_S}:${OLD}`)

const { verifyJwt } = await import("../src/auth.js")
const { verifySignedToken } = await import("../src/middleware/signed-urls.js")

const before = (EXPIRY_S - 60) * 1000
const atExpiry = EXPIRY_S * 1000

function bearerSignedWith(secret: string): string {
  const header = Buffer.from(JSON.stringify({ alg: "HS256", typ: "JWT" })).toString("base64url")
  const payload = Buffer.from(JSON.stringify({ role: "authenticated", sub: "u1", exp: 4_000_000_000 })).toString("base64url")
  const sig = createHmac("sha256", secret).update(`${header}.${payload}`).digest("base64url")
  return `${header}.${payload}.${sig}`
}

function signedUrlWith(secret: string, bucket: string, path: string): string {
  const payload = Buffer.from(JSON.stringify({ b: bucket, p: path, exp: 4_000_000_000 })).toString("base64url")
  return `${payload}.${createHmac("sha256", secret).update(payload).digest("base64url")}`
}

describe("a bearer token across a rotation", () => {
  it("verifies when signed with the replaced secret inside the window", () => {
    expect(verifyJwt(bearerSignedWith(OLD), before)?.sub).toBe("u1")
  })

  it("is refused once the window has closed", () => {
    expect(verifyJwt(bearerSignedWith(OLD), atExpiry)).toBeNull()
  })

  it("verifies when signed with the current secret after the window", () => {
    expect(verifyJwt(bearerSignedWith(NEW), atExpiry)?.sub).toBe("u1")
  })

  it("is refused when signed with neither", () => {
    expect(verifyJwt(bearerSignedWith("another-secret"), before)).toBeNull()
  })
})

describe("a signed URL across a rotation", () => {
  it("verifies when signed with the replaced secret inside the window", () => {
    expect(verifySignedToken(signedUrlWith(OLD, "b", "a.png"), "b", "a.png", before)).not.toBeNull()
  })

  it("is refused once the window has closed", () => {
    expect(verifySignedToken(signedUrlWith(OLD, "b", "a.png"), "b", "a.png", atExpiry)).toBeNull()
  })

  it("verifies when signed with the current secret", () => {
    expect(verifySignedToken(signedUrlWith(NEW, "b", "a.png"), "b", "a.png", atExpiry)).not.toBeNull()
  })
})
