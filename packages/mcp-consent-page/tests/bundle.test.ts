import { mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync, existsSync } from "node:fs"
import { tmpdir } from "node:os"
import { join, resolve } from "node:path"
import { fileURLToPath } from "node:url"
import { build } from "vite"
import { beforeAll, describe, expect, it } from "vitest"
import { copyBundle } from "../scripts/copy-bundle.mjs"
import { BASE } from "../vite.config.js"

/**
 * The build the auth server embeds. It is served with
 * `default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'`, so the page must
 * carry no inline script or style, load every file by the path the server serves it at, and use
 * nothing a strict policy refuses.
 */

const ROOT = resolve(fileURLToPath(import.meta.url), "..", "..")
let dist = ""
let html = ""

beforeAll(async () => {
  dist = mkdtempSync(join(tmpdir(), "consent-bundle-"))
  await build({ root: ROOT, logLevel: "silent", build: { outDir: dist, emptyOutDir: true } })
  html = readFileSync(join(dist, "index.html"), "utf8")
}, 120_000)

function assets(extension: string): string[] {
  return readdirSync(join(dist, "assets")).filter((f) => f.endsWith(extension))
}

describe("the built page", () => {
  it("has no inline script, no inline style and no inline handler", () => {
    const scripts = [...html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/g)]
    expect(scripts.length).toBeGreaterThan(0)
    for (const [, attrs, body] of scripts) {
      expect(attrs).toMatch(/\bsrc="/)
      expect(body?.trim()).toBe("")
    }
    expect(html).not.toMatch(/<style\b/i)
    expect(html).not.toMatch(/\sstyle="/i)
    expect(html).not.toMatch(/\son[a-z]+="/i)
  })

  it("names its script and stylesheet by the path the auth server serves them at, hashed", () => {
    expect(BASE).toBe("/auth/v1/oauth/consent/")
    expect(html).toMatch(/<script type="module"[^>]*src="\/auth\/v1\/oauth\/consent\/assets\/index-[\w-]+\.js"/)
    expect(html).toMatch(/<link rel="stylesheet"[^>]*href="\/auth\/v1\/oauth\/consent\/assets\/style-[\w-]+\.css"/)
    expect(assets(".js")).toHaveLength(1)
    expect(assets(".css")).toHaveLength(1)
  })

  it("loads no script but its own: nothing serves /supatype-env.js for it, and it needs none", () => {
    expect(html).not.toContain("supatype-env")
    const sources = [...html.matchAll(/<script\b[^>]*\bsrc="([^"]*)"/g)].map((m) => m[1])
    expect(sources).toHaveLength(1)
    expect(sources[0]).toMatch(/^\/auth\/v1\/oauth\/consent\/assets\/index-[\w-]+\.js$/)
  })

  it("asks for the app's name under its own address", () => {
    const js = readFileSync(join(dist, "assets", assets(".js")[0] ?? ""), "utf8")
    expect(js).toContain("/config")
  })

  it("holds nothing a strict policy refuses: no eval, no data: URL in the styles, no import from elsewhere", () => {
    const js = readFileSync(join(dist, "assets", assets(".js")[0] ?? ""), "utf8")
    const css = readFileSync(join(dist, "assets", assets(".css")[0] ?? ""), "utf8")
    expect(js).not.toMatch(/\beval\(|new Function\(/)
    expect(css).not.toContain("url(data:")
    expect(css).not.toMatch(/@import/)
    expect(css).toContain(".min-h-screen")
  })
})

describe("copy-bundle", () => {
  it("replaces the page and its assets in the target and leaves the rest of it alone", () => {
    const target = mkdtempSync(join(tmpdir(), "consent-target-"))
    mkdirSync(join(target, "assets"))
    writeFileSync(join(target, "index.html"), "placeholder")
    writeFileSync(join(target, "assets", "old-1234.js"), "old")
    writeFileSync(join(target, "README.md"), "notes")

    copyBundle(target, dist)

    expect(readFileSync(join(target, "index.html"), "utf8")).toBe(html)
    expect(existsSync(join(target, "assets", "old-1234.js"))).toBe(false)
    expect(readdirSync(join(target, "assets")).sort()).toEqual(readdirSync(join(dist, "assets")).sort())
    expect(readFileSync(join(target, "README.md"), "utf8")).toBe("notes")
  })

  it("creates the target when it does not exist", () => {
    const target = join(mkdtempSync(join(tmpdir(), "consent-parent-")), "consentui")
    copyBundle(target, dist)
    expect(existsSync(join(target, "index.html"))).toBe(true)
  })

  it("refuses when there is no build to copy", () => {
    const empty = mkdtempSync(join(tmpdir(), "consent-empty-"))
    expect(() => copyBundle(join(empty, "target"), join(empty, "dist"))).toThrow(/Run "pnpm --filter @supatype\/mcp-consent-page build"/)
  })
})
