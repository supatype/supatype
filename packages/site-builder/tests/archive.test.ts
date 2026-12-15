import { mkdtempSync, mkdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { gunzipSync } from "node:zlib"
import { afterEach, describe, expect, it } from "vitest"
import { createOutputArchive, readOutputTree } from "../src/archive.js"
import { uploadOutput } from "../src/upload.js"

const roots: string[] = []
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true })
})

function tempRoot(): string {
  const root = mkdtempSync(join(tmpdir(), "supatype-archive-"))
  roots.push(root)
  return root
}

function tarNames(raw: Buffer): string[] {
  const names: string[] = []
  for (let at = 0; at + 512 <= raw.length; ) {
    const header = raw.subarray(at, at + 512)
    if (header.every((byte) => byte === 0)) break
    const name = header.subarray(0, 100).toString("utf8").replace(/\0.*$/, "")
    const size = parseInt(header.subarray(124, 136).toString("ascii").replace(/\0.*$/, "").trim(), 8)
    if (name !== "") names.push(name)
    at += 512 + Math.ceil(size / 512) * 512
  }
  return names
}

describe("createOutputArchive", () => {
  it("packs regular files in sorted path order and refuses symlinks", () => {
    const root = tempRoot()
    mkdirSync(join(root, "assets"))
    writeFileSync(join(root, "index.html"), "index")
    writeFileSync(join(root, "assets", "app.js"), "js")
    const archive = createOutputArchive(root)
    expect(tarNames(gunzipSync(archive))).toEqual(["assets/app.js", "index.html"])
    expect(readOutputTree(root).map((file) => file.path)).toEqual(["assets/app.js", "index.html"])
    symlinkSync(join(root, "index.html"), join(root, "link.html"))
    expect(() => createOutputArchive(root)).toThrow("symlinks")
  })
})

describe("uploadOutput", () => {
  it("POSTs the archive with the Bearer token and fails on a non-2xx answer", async () => {
    const root = tempRoot()
    writeFileSync(join(root, "index.html"), "index")
    const calls: Array<{ url: string; init: RequestInit }> = []
    const fetchImpl: typeof fetch = async (input, init) => {
      calls.push({ url: String(input), init: init ?? {} })
      return new Response("ok", { status: 200 })
    }
    await uploadOutput({ outputDir: root, uploadUrl: "https://api.example.com/upload/", token: "build-token", fetchImpl })
    expect(calls).toHaveLength(1)
    expect(calls[0]?.url).toBe("https://api.example.com/upload/")
    expect(calls[0]?.init.method).toBe("POST")
    expect(calls[0]?.init.headers).toEqual({ Authorization: "Bearer build-token", "Content-Type": "application/gzip" })
    const failing: typeof fetch = async () => new Response("bad output", { status: 400 })
    await expect(uploadOutput({ outputDir: root, uploadUrl: "https://api.example.com/upload", token: "build-token", fetchImpl: failing })).rejects.toThrow("HTTP 400")
    await expect(uploadOutput({ outputDir: root, uploadUrl: "ftp://example.com/upload", token: "t", fetchImpl })).rejects.toThrow("HTTP")
    await expect(uploadOutput({ outputDir: root, uploadUrl: "https://api.example.com/upload", token: " ", fetchImpl })).rejects.toThrow("empty")
  })
})
