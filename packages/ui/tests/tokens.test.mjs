// Every colour a part draws with comes from a named token (a --st-* custom property with a default),
// and those names and defaults are written in one place: src/tokens.ts.
import { test } from "node:test"
import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
import { readdirSync, readFileSync } from "node:fs"
import { dirname, join, resolve } from "node:path"
import { fileURLToPath, pathToFileURL } from "node:url"

const pkgDir = resolve(dirname(fileURLToPath(import.meta.url)), "..")
const srcDir = join(pkgDir, "src")
const HUES = "neutral|gray|grey|slate|zinc|stone|purple|red|green|blue|yellow|orange|amber|lime|emerald|teal|cyan|sky|indigo|violet|fuchsia|pink|rose|white|black"
const UTILITIES = "bg|text|border|ring|ring-offset|outline|accent|fill|stroke|divide|placeholder|from|via|to|shadow|decoration|caret"
const PALETTE_CLASS = new RegExp(String.raw`(?<![\w-])(?:${UTILITIES})-(?:${HUES})(?:-\d{2,3})?(?:/\d+)?(?![\w-])`, "g")
const THEME_LOOKUP = /theme\(colors\./g

/** The .ts and .tsx files directly under src, other than tokens.ts, with their text. */
function partFiles() {
  return readdirSync(srcDir)
    .filter((f) => /\.tsx?$/.test(f) && f !== "tokens.ts")
    .map((f) => [f, readFileSync(join(srcDir, f), "utf8")])
}

test("no part uses a palette colour class directly: bg-white, text-neutral-900, ring-purple-500 and the like", () => {
  const offences = partFiles().flatMap(([file, text]) => [...text.matchAll(PALETTE_CLASS)].map((m) => `${file}: ${m[0]}`))
  assert.deepEqual(offences, [])
})

test("no part looks a colour up in the Tailwind theme itself: only tokens.ts holds defaults", () => {
  const offences = partFiles().filter(([, text]) => THEME_LOOKUP.test(text)).map(([file]) => file)
  assert.deepEqual(offences, [])
})

test("no part writes a --st-* variable itself: it takes the class from tokens.ts", () => {
  const offences = partFiles().filter(([, text]) => /--st-/.test(text)).map(([file]) => file)
  assert.deepEqual(offences, [])
})

const { TOKENS } = await import(pathToFileURL(join(pkgDir, "scripts/tokens.spec.mjs")).href)
const tokensSource = readFileSync(join(srcDir, "tokens.ts"), "utf8")

/** How the README writes a default: "neutral.900", or "neutral.800 at 40%". */
const written = (value) => (Array.isArray(value) ? `${value[0]} at ${value[1]}%` : value)

test("src/tokens.ts is what scripts/gen-tokens.mjs writes from the spec", () => {
  execFileSync(process.execPath, [join(pkgDir, "scripts/gen-tokens.mjs"), "--check"], { stdio: "pipe" })
})

test("every variable in src/tokens.ts is a token of the spec, and every token is used by a class", () => {
  const used = new Set([...tokensSource.matchAll(/var\(--st-([a-z-]+),/g)].map((m) => m[1]))
  assert.deepEqual([...used].filter((name) => !(name in TOKENS)), [])
  assert.deepEqual(Object.keys(TOKENS).filter((name) => !used.has(name)), [])
})

test("the README lists every token with its light and dark default", () => {
  const readme = readFileSync(join(pkgDir, "README.md"), "utf8")
  const missing = Object.entries(TOKENS).filter(([name, [light, dark = light]]) => {
    const row = readme.split(/\r?\n/).find((line) => line.startsWith(`| \`--st-${name}\` |`))
    return row === undefined || !row.includes(`| ${written(light)} | ${written(dark)} |`)
  })
  assert.deepEqual(missing.map(([name]) => name), [])
})

test("a default is a theme lookup, so an app's own palette is kept: no hex or rgb literal in a class", () => {
  assert.doesNotMatch(tokensSource.split("export const tk")[1], /#[0-9a-f]{3,8}\b|rgb\(/i)
})

test("dist/tokens.js holds classes only: a stray string such as \"ring\" would be read as a class by an app's Tailwind", () => {
  const built = readFileSync(join(pkgDir, "dist/tokens.js"), "utf8")
  const strings = [...built.matchAll(/"((?:[^"\\]|\\.)*)"/g)].map((m) => m[1])
  assert.deepEqual(strings.filter((s) => !s.includes("var(--st-")), [])
  assert.doesNotMatch(built, /TOKEN_DEFAULTS/)
})

test("the package entry exports `tk`, so a package built on the parts can colour its own markup with the same tokens", async () => {
  const entry = await import(pathToFileURL(join(pkgDir, "dist/index.js")).href)
  assert.equal(typeof entry.tk, "object")
  assert.equal(entry.tk.textMutedForeground, (await import(pathToFileURL(join(pkgDir, "dist/tokens.js")).href)).tk.textMutedForeground)
})
