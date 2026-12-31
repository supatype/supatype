/**
 * Stored objects share their origin with the static site, Studio and the API. Uploaded HTML, SVG or
 * other active content rendered inline would run its scripts on that origin, so active types must
 * be served as attachments with nosniff and a sandboxed CSP while safe images and PDFs stay inline.
 */
import { IncomingMessage, ServerResponse } from "node:http"
import { Socket } from "node:net"
import { beforeAll, describe, expect, it, vi } from "vitest"
import type { BucketRow } from "../src/db.js"
import type { RequestContext } from "../src/server.js"

vi.mock("../src/db.js", () => ({ getBucket: vi.fn(), touchObject: vi.fn(), readVerdict: vi.fn() }))
vi.mock("../src/object-store.js", () => ({ getObject: vi.fn(), objectKey: (name: string) => name }))
vi.stubEnv("JWT_SECRET", "download-content-security-test-secret-at-least-32-chars")

const db = await import("../src/db.js")
const store = await import("../src/object-store.js")
const { downloadPublic, downloadAuthenticated, downloadSigned } = await import("../src/routes/objects.js")
const { createSignedToken } = await import("../src/middleware/signed-urls.js")

type Route = (ctx: RequestContext) => Promise<void>

interface Served {
  status: number
  headers: Map<string, string>
  body: Buffer
}

let body = Buffer.alloc(0)
let contentType = "text/html"

function bucket(access_mode: BucketRow["access_mode"]): BucketRow {
  return {
    id: "b",
    name: "b",
    public: access_mode === "public",
    access_mode,
    file_size_limit: null,
    allowed_mime_types: null,
    s3_bucket_policy: null,
    created_at: "",
    updated_at: "",
  }
}

async function serve(
  route: Route,
  opts: { wildcard?: string; query?: string; jwt?: RequestContext["jwt"] } = {},
): Promise<Served> {
  const wildcard = opts.wildcard ?? "file.bin"
  const req = new IncomingMessage(new Socket())
  const res = new ServerResponse(req)
  // writeHead keeps the headers it is given readable by getHeader only once one has been set.
  res.setHeader("X-Test", "1")
  let written: Buffer = Buffer.alloc(0)
  res.end = ((chunk?: unknown) => {
    if (chunk !== undefined) written = Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk))
    return res
  }) as ServerResponse["end"]
  const url = new URL(`http://s/x${opts.query ? `?${opts.query}` : ""}`)
  await route({ req, res, jwt: opts.jwt ?? null, params: { bucket: "b", wildcard }, url })
  const headers = new Map<string, string>()
  for (const name of res.getHeaderNames()) {
    const value = res.getHeader(name)
    if (value !== undefined) headers.set(name, Array.isArray(value) ? value.join(", ") : String(value))
  }
  return { status: res.statusCode, headers, body: written }
}

function expectActiveProtection(served: Served): void {
  expect(served.status).toBe(200)
  expect(served.headers.get("x-content-type-options")).toBe("nosniff")
  expect(served.headers.get("content-disposition")).toMatch(/^attachment; filename="/)
  const csp = served.headers.get("content-security-policy") ?? ""
  expect(csp).toContain("default-src 'none'")
  expect(csp).toContain("sandbox")
}

beforeAll(() => {
  vi.mocked(db.touchObject).mockResolvedValue({ name: "stored", version: null })
  vi.mocked(db.readVerdict).mockResolvedValue("visible")
  vi.mocked(store.getObject).mockImplementation(async () => ({
    body,
    contentType,
    contentLength: body.length,
  }))
})

describe("downloaded object content security", () => {
  it.each([
    "text/html",
    "text/html; charset=utf-8",
    "application/xhtml+xml",
    "image/svg+xml",
    "application/xml",
    "text/xml",
    "application/javascript",
    "text/javascript",
    "text/css",
  ])("serves active type %s as an attachment with nosniff and a sandboxed CSP", async (type) => {
    contentType = type
    body = Buffer.from("<script>alert(1)</script>")
    vi.mocked(db.getBucket).mockResolvedValue(bucket("public"))
    const served = await serve(downloadPublic, { wildcard: "upload.bin" })
    expect(served.headers.get("content-type")).toBe(type)
    expectActiveProtection(served)
    expect(served.body.equals(body)).toBe(true)
  })

  it.each([
    "image/png,text/html",
    "image/png, text/html",
    "image/png;x=1,text/html;charset=utf-8",
    "image/png,image/svg+xml",
  ])("serves ambiguous content type %s as an octet-stream attachment", async (type) => {
    contentType = type
    body = Buffer.from("<script>alert(1)</script>")
    vi.mocked(db.getBucket).mockResolvedValue(bucket("public"))
    const served = await serve(downloadPublic, { wildcard: "upload.png" })
    expect(served.headers.get("content-type")).toBe("application/octet-stream")
    expectActiveProtection(served)
  })

  it("serves application/octet-stream as an attachment", async () => {
    contentType = "application/octet-stream"
    body = Buffer.from("unknown bytes")
    vi.mocked(db.getBucket).mockResolvedValue(bucket("public"))
    const served = await serve(downloadPublic, { wildcard: "upload.bin" })
    expect(served.headers.get("content-type")).toBe("application/octet-stream")
    expectActiveProtection(served)
  })

  it("keeps safe images and PDFs inline with nosniff", async () => {
    vi.mocked(db.getBucket).mockResolvedValue(bucket("public"))
    for (const [type, wildcard] of [
      ["image/png", "photo.png"],
      ["image/jpeg", "photo.jpg"],
      ["application/pdf", "document.pdf"],
      ["text/plain", "notes.txt"],
    ] as const) {
      contentType = type
      body = Buffer.from("safe bytes")
      const served = await serve(downloadPublic, { wildcard })
      expect(served.status).toBe(200)
      expect(served.headers.get("content-type")).toBe(type)
      expect(served.headers.get("x-content-type-options")).toBe("nosniff")
      expect(served.headers.has("content-disposition")).toBe(false)
      expect(served.headers.get("cache-control")).toBe("public, max-age=3600")
    }
  })

  it("protects active content on the authenticated and signed download routes", async () => {
    contentType = "text/html"
    body = Buffer.from("<script>alert(1)</script>")
    vi.mocked(db.getBucket).mockResolvedValue(bucket("private"))

    const authenticated = await serve(downloadAuthenticated, {
      wildcard: "page.html",
      jwt: { sub: "user-1", role: "authenticated" },
    })
    expectActiveProtection(authenticated)
    expect(authenticated.headers.get("cache-control")).toBe("private, no-store")

    const token = createSignedToken("b", "page.html", 120)
    const signed = await serve(downloadSigned, {
      wildcard: "page.html",
      query: `token=${encodeURIComponent(token)}`,
    })
    expectActiveProtection(signed)
    expect(signed.headers.get("cache-control")).toMatch(/^public, max-age=\d+$/)
  })

  it("cannot inject response headers through a stored object name", async () => {
    contentType = "text/html"
    body = Buffer.from("<script>alert(1)</script>")
    vi.mocked(db.getBucket).mockResolvedValue(bucket("public"))
    const served = await serve(downloadPublic, { wildcard: 'evil"\r\nX-Injected: 1.html' })
    expectActiveProtection(served)
    expect(served.headers.has("x-injected")).toBe(false)
    const disposition = served.headers.get("content-disposition") ?? ""
    expect(disposition).not.toMatch(/[\r\n]/)
    expect(disposition).toContain("filename*=UTF-8''evil%22%0D%0AX-Injected%3A%201.html")
  })
})
