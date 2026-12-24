import { execFileSync } from "node:child_process"
import { mkdtempSync, readFileSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { gzipSync } from "node:zlib"
import { build } from "esbuild"
import { afterAll, describe, expect, it } from "vitest"

/** The plan's budget for the lazy module: it bundles React, Lexical and the editor, since a site has none of them. */
const RICH_TEXT_BUDGET_BYTES = 200 * 1024
/** The standalone script every editing page loads. */
const BRIDGE_BUDGET_BYTES = 12 * 1024

/** A full build runs three bundles, and the suite runs beside other heavy tests. */
const BUILD_TIMEOUT_MS = 60_000

const out = mkdtempSync(join(tmpdir(), "rich-text-"))
afterAll(() => rmSync(out, { recursive: true, force: true }))

const gzipped = (file: string): number => gzipSync(readFileSync(join(out, file))).length

describe("rich-text.js", () => {
  it("is built by the real build script, and stays under 200 KB gzipped", () => {
    execFileSync(process.execPath, ["scripts/build.mjs"], { env: { ...process.env, BRIDGE_OUT_DIR: out }, stdio: "pipe" })
    expect(gzipped("rich-text.js")).toBeLessThan(RICH_TEXT_BUDGET_BYTES)
  }, BUILD_TIMEOUT_MS)

  it("is self-contained: it imports nothing the page would have to provide", () => {
    const source = readFileSync(join(out, "rich-text.js"), "utf8")
    expect(source).not.toMatch(/(^|[;}\n])\s*(import|export)\s*[\w{*"']+[^;]*?\bfrom\s*["']|(^|[;}\n])\s*import\s*["']/)
    expect(source).not.toMatch(/\brequire\(/)
    expect(source).toMatch(/supatype-richtext-chrome/)
  })

  it("is imported by the npm build in a way a site's bundler can follow", () => {
    const source = readFileSync(join(out, "index.js"), "utf8")
    expect(source).toContain('import("@supatype/visual-editor/rich-text")')
    expect(source).toMatch(/import\(\s*\/\* webpackIgnore: true \*\//)
  })

  it("is left out of bridge.js, which only loads it", () => {
    expect(readFileSync(join(out, "bridge.js"), "utf8")).not.toMatch(/supatype-richtext-chrome|lexical/i)
  })
})

describe("bridge.js with the rich text loader", () => {
  it("stays under 12 KB gzipped once the bridge carries the loader", async () => {
    const result = await build({
      stdin: { contents: 'import "./src/auto.ts"\nimport { attachRichText } from "./src/rich-text-loader.ts"\nglobalThis.attach = attachRichText', resolveDir: process.cwd() },
      bundle: true, minify: true, format: "iife", target: "es2020", write: false, logLevel: "error", external: ["@supatype/visual-editor/rich-text"],
    })
    const code = result.outputFiles[0]?.contents ?? new Uint8Array()
    expect(gzipSync(code).length).toBeLessThan(BRIDGE_BUDGET_BYTES)
  }, BUILD_TIMEOUT_MS)
})
