import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterEach, describe, expect, it } from "vitest"
import { extractSourceArchive, sourceFileTarget, unpackSourceTar, validateSourcePath } from "../src/source-archive.js"
import { paxPathEntry, tarGz, type TestTarEntry } from "./support/tar.js"

const roots: string[] = []
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true })
})

function tempRoot(): string {
  const root = mkdtempSync(join(tmpdir(), "supatype-source-"))
  roots.push(root)
  return root
}

function refusal(entries: readonly TestTarEntry[]): string {
  const result = unpackSourceTar(tarGz(entries))
  return result.ok ? "" : result.error
}

describe("validateSourcePath", () => {
  it("accepts relative POSIX paths and normalizes to NFC", () => {
    expect(validateSourcePath("src/index.ts")).toEqual({ ok: true, path: "src/index.ts" })
    const composed = "cafe\u0301/index.ts"
    const checked = validateSourcePath(composed)
    expect(checked.ok).toBe(true)
    if (checked.ok) expect(checked.path).toBe("cafe\u0301/index.ts".normalize("NFC"))
  })

  it("refuses traversal, absolute, Windows and protected names", () => {
    for (const path of ["", "../evil", "a/../../evil", "/abs", "C:/abs", "a\\b", "a//b", "\u0000a"]) {
      expect(validateSourcePath(path).ok, path).toBe(false)
    }
    for (const path of [".env", ".env.local", ".env-production", ".git/config", "node_modules/x", ".supatype/manifest.json"]) {
      expect(validateSourcePath(path).ok, path).toBe(false)
    }
  })
})

describe("unpackSourceTar", () => {
  it("reads regular files and directories, sorted by path", () => {
    const result = unpackSourceTar(tarGz([
      { path: "src", kind: "directory" },
      { path: "src/b.ts", data: "b" },
      { path: "a.ts", data: "a" },
    ]))
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.files.map((file) => file.path)).toEqual(["a.ts", "src/b.ts"])
    expect(result.files[0]?.data.toString("utf8")).toBe("a")
  })

  it("refuses links, special files, duplicates and bad paths", () => {
    expect(refusal([{ path: "link", kind: "symlink", linkname: "/etc/passwd" }])).toContain("links and special files")
    expect(refusal([{ path: "hard", kind: "hardlink", linkname: "a" }])).toContain("links and special files")
    expect(refusal([{ path: "pipe", kind: "fifo" }])).toContain("links and special files")
    expect(refusal([{ path: "a", data: "1" }, { path: "a", data: "2" }])).toContain("appears twice")
    expect(refusal([{ path: "../escape", data: "x" }])).toContain("dot segment")
    expect(refusal([{ path: ".env", data: "SECRET=1" }])).toContain(".env")
  })

  it("reads a pax long path and rejects data that is not gzip", () => {
    const longPath = `src/${"a".repeat(180)}.ts`
    const result = unpackSourceTar(tarGz([paxPathEntry(longPath), { path: "ignored", data: "long" }]))
    expect(result.ok).toBe(true)
    if (result.ok) expect(result.files[0]?.path).toBe(longPath)
    expect(unpackSourceTar(Buffer.from("plain text")).ok).toBe(false)
  })
})

describe("extractSourceArchive", () => {
  it("writes files only inside the fresh source root", () => {
    const root = tempRoot()
    const source = join(root, "source")
    extractSourceArchive(tarGz([{ path: "src/index.html", data: "<h1>hi</h1>" }]), source)
    expect(readFileSync(join(source, "src/index.html"), "utf8")).toBe("<h1>hi</h1>")
    expect(sourceFileTarget(source, "../escape")).toBeUndefined()
    expect(sourceFileTarget(source, "..\\escape")).toBeUndefined()
  })

  it("writes nothing when an entry escapes or is a link", () => {
    const root = tempRoot()
    const source = join(root, "source")
    expect(() => extractSourceArchive(tarGz([{ path: "../escape", data: "x" }]), source)).toThrow("dot segment")
    expect(existsSync(join(root, "escape"))).toBe(false)
    expect(() => extractSourceArchive(tarGz([{ path: "link", kind: "symlink", linkname: "/etc/passwd" }]), source)).toThrow(
      "links and special files",
    )
  })
})
