import { linkSync, mkdirSync, symlinkSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { randomBytes } from "node:crypto"
import { describe, expect, it } from "vitest"
import {
  collectSiteSourceFiles,
  MAX_SITE_SOURCE_BYTES,
  MAX_SITE_SOURCE_FILES,
  packSiteSource,
  packSiteSourceDir,
  sourcePathProblem,
} from "../src/site-source-pack.js"
import { readTarGz } from "../src/tar-reader.js"
import { tempProject } from "./support/command-run.js"

function writeFiles(root: string, files: Record<string, string>): void {
  for (const [path, content] of Object.entries(files)) {
    const full = join(root, path)
    mkdirSync(join(full, ".."), { recursive: true })
    writeFileSync(full, content)
  }
}

describe("site source path rules", () => {
  it.each([
    ["/etc/passwd", "must be relative"],
    ["../outside.txt", "no empty, . or .. segments"],
    ["src/../../x", "no empty, . or .. segments"],
    ["src/./x", "no empty, . or .. segments"],
    ["C:/site/index.html", "must not start with a drive letter"],
    ["src\\main.ts", "must use POSIX separators"],
    [".env", "excluded path segment"],
    ["web/.env.local", "excluded path segment"],
    ["web/.env.production", "excluded path segment"],
    [".git/config", "excluded path segment"],
    ["web/node_modules/pkg/index.js", "excluded path segment"],
    [".supatype/link.json", "excluded path segment"],
    ["src/a:b.ts", "must not contain a colon"],
    ["", "is empty"],
  ])("refuses %j", (path, said) => {
    expect(sourcePathProblem(path)).toContain(said)
  })

  it("accepts normal relative POSIX paths", () => {
    expect(sourcePathProblem("web/src/main.ts")).toBeUndefined()
    expect(sourcePathProblem("package.json")).toBeUndefined()
  })
})

describe("packSiteSource", () => {
  const file = (path: string, content: string) => ({ path, content: Buffer.from(content) })

  it("packs deterministically with sorted paths and zeroed metadata", () => {
    const files = [file("src/b.ts", "export const b = 2\n"), file("a.txt", "alpha\n"), file("src/a.ts", "export const a = 1\n")]
    const first = packSiteSource(files)
    const second = packSiteSource([...files].reverse())
    expect(first.gz.equals(second.gz)).toBe(true)
    expect(first.gz.subarray(4, 8)).toEqual(Buffer.from([0, 0, 0, 0]))
    const entries = readTarGz(first.gz)
    expect(entries.map((entry) => entry.path)).toEqual(["a.txt", "src/a.ts", "src/b.ts"])
    expect(entries.map((entry) => entry.data.toString("utf8"))).toEqual(["alpha\n", "export const a = 1\n", "export const b = 2\n"])
  })

  it("splits long paths into the ustar prefix and name fields", () => {
    const longPath = `${"nested/".repeat(18)}file.txt`
    const entries = readTarGz(packSiteSource([file(longPath, "x")]).gz)
    expect(entries.map((entry) => entry.path)).toEqual([longPath])
  })

  it("refuses invalid paths, duplicates and the file cap", () => {
    expect(() => packSiteSource([file("../bad.txt", "x")])).toThrow("Site source path")
    expect(() => packSiteSource([file("a.txt", "1"), file("a.txt", "2")])).toThrow("two files")
    expect(MAX_SITE_SOURCE_FILES).toBe(2000)
    const tooMany = Array.from({ length: 2001 }, (_, index) => file(`f${index}.txt`, ""))
    expect(() => packSiteSource(tooMany)).toThrow("more than the limit of 2000")
  })

  it("refuses an archive over the compressed size cap", () => {
    expect(MAX_SITE_SOURCE_BYTES).toBe(20 * 1024 * 1024)
    const incompressible = randomBytes(4096)
    expect(() => packSiteSource([{ path: "blob.bin", content: incompressible }], { maxCompressedBytes: 100 })).toThrow(
      "more than the limit of 100 bytes",
    )
  })
})

describe("collectSiteSourceFiles", () => {
  it("excludes dependency, build, VCS, Supatype and dotenv paths before packing", () => {
    const project = tempProject("site-source-pack")
    try {
      writeFiles(project.dir, {
        "package.json": "{}",
        "src/main.ts": "console.log('ok')\n",
        "web/index.html": "<html></html>",
        "node_modules/pkg/index.js": "x",
        "web/node_modules/pkg/index.js": "x",
        ".git/config": "x",
        "dist/app.js": "x",
        "web/dist/app.js": "x",
        ".next/cache": "x",
        ".svelte-kit/out": "x",
        ".astro/types.d.ts": "x",
        ".supatype/link.json": "{}",
        ".env": "SECRET=1",
        "web/.env.local": "SECRET=1",
        "web/.env.production": "SECRET=1",
      })
      const paths = collectSiteSourceFiles(project.dir).map((entry) => entry.path)
      expect(paths).toEqual(["package.json", "src/main.ts", "web/index.html"])
      const packed = packSiteSourceDir(project.dir)
      expect(readTarGz(packed.gz).map((entry) => entry.path)).toEqual(paths)
    } finally {
      project.remove()
    }
  })

  it("refuses symbolic links when the platform allows creating one", () => {
    const project = tempProject("site-source-symlink")
    try {
      writeFiles(project.dir, { "a.txt": "a" })
      try {
        symlinkSync(join(project.dir, "a.txt"), join(project.dir, "link.txt"))
      } catch {
        return
      }
      expect(() => collectSiteSourceFiles(project.dir)).toThrow("symbolic link")
    } finally {
      project.remove()
    }
  })

  it("refuses hard links", () => {
    const project = tempProject("site-source-hardlink")
    try {
      writeFiles(project.dir, { "a.txt": "a" })
      linkSync(join(project.dir, "a.txt"), join(project.dir, "hard.txt"))
      expect(() => collectSiteSourceFiles(project.dir)).toThrow("hard link")
    } finally {
      project.remove()
    }
  })
})
