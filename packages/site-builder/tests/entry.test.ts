import { spawnSync } from "node:child_process"
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterEach, describe, expect, it } from "vitest"
import { tarGz } from "./support/tar.js"

const ENTRY = join(import.meta.dirname, "..", "dist", "main.js")
const roots: string[] = []
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true })
})

function tempRoot(): string {
  const root = mkdtempSync(join(tmpdir(), "supatype-entry-"))
  roots.push(root)
  return root
}

describe.skipIf(!existsSync(ENTRY))("supatype-site-build entrypoint", () => {
  it("builds a static source snapshot into the mounted output directory", () => {
    const root = tempRoot()
    const request = join(root, "request")
    const secrets = join(root, "secrets")
    const output = join(root, "output")
    mkdirSync(request)
    mkdirSync(secrets)
    writeFileSync(join(secrets, "CMS_TOKEN"), "token-value")
    writeFileSync(join(request, "source.tar.gz"), tarGz([
      { path: "index.html", data: "<h1>hello</h1>" },
      { path: "assets/app.js", data: "console.log('hi')" },
    ]))
    writeFileSync(join(request, "manifest.json"), JSON.stringify({
      build: { framework: "static", packageManager: "npm", directory: ".", outputDirectory: ".", spa: true },
      apiUrl: "https://api.example.com",
      anonKey: "anon-key",
      publicEnv: { MAPS_KEY: "public" },
      secrets: ["CMS_TOKEN"],
    }))
    const result = spawnSync(process.execPath, [
      ENTRY, "--request-dir", request, "--secrets-dir", secrets, "--output-dir", output,
    ], { encoding: "utf8" })
    expect(result.status, result.stderr).toBe(0)
    expect(readFileSync(join(output, "index.html"), "utf8")).toBe("<h1>hello</h1>")
    expect(readFileSync(join(output, "assets/app.js"), "utf8")).toBe("console.log('hi')")
  })

  it("exits non-zero on a traversal entry without writing output", () => {
    const root = tempRoot()
    const request = join(root, "request")
    const output = join(root, "output")
    mkdirSync(request)
    writeFileSync(join(request, "source.tar.gz"), tarGz([{ path: "../escape", data: "x" }]))
    writeFileSync(join(request, "manifest.json"), JSON.stringify({ build: { framework: "static" } }))
    const result = spawnSync(process.execPath, [ENTRY, "--request-dir", request, "--output-dir", output], { encoding: "utf8" })
    expect(result.status).not.toBe(0)
    expect(result.stderr).toContain("dot segment")
    expect(existsSync(join(output, "index.html"))).toBe(false)
    expect(existsSync(join(root, "escape"))).toBe(false)
  })
})
