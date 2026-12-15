import { mkdtempSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterEach, describe, expect, it } from "vitest"
import { copyBuildOutput } from "../src/output.js"

const roots: string[] = []
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true })
})

function tempDir(): string {
  const root = mkdtempSync(join(tmpdir(), "supatype-output-"))
  roots.push(root)
  return root
}

describe("copyBuildOutput", () => {
  it("replaces the output directory with the build output and skips node_modules", () => {
    const root = tempDir()
    const source = join(root, "source")
    const output = join(root, "output")
    mkdirSync(join(source, "assets"), { recursive: true })
    mkdirSync(join(source, "node_modules", "pkg"), { recursive: true })
    mkdirSync(join(output, "stale"), { recursive: true })
    writeFileSync(join(source, "index.html"), "index")
    writeFileSync(join(source, "assets", "app.js"), "js")
    writeFileSync(join(source, "node_modules", "pkg", "index.js"), "dep")
    writeFileSync(join(output, "stale", "old.html"), "old")
    copyBuildOutput(source, output)
    expect(readFileSync(join(output, "index.html"), "utf8")).toBe("index")
    expect(readFileSync(join(output, "assets", "app.js"), "utf8")).toBe("js")
    expect(() => readFileSync(join(output, "stale", "old.html"), "utf8")).toThrow()
    expect(() => readFileSync(join(output, "node_modules", "pkg", "index.js"), "utf8")).toThrow()
  })

  it("refuses missing output, the same directory and symlinks", () => {
    const root = tempDir()
    const source = join(root, "source")
    const output = join(root, "output")
    mkdirSync(source)
    expect(() => copyBuildOutput(source, source)).toThrow("may not be the build output directory itself")
    symlinkSync(join(root, "elsewhere"), join(source, "link"))
    expect(() => copyBuildOutput(source, output)).toThrow("symlinks")
    expect(() => copyBuildOutput(join(root, "missing"), output)).toThrow("not found")
  })
})
