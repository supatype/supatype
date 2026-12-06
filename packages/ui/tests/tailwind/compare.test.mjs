// The colours @supatype/ui's parts resolve to are the colours of their tokens' defaults: every colour
// class on the fixture page, and every class in the token table, compiled with Tailwind v3 and v4,
// must resolve to the colour that the token's default (scripts/tokens.spec.mjs) has in that version.
// The spec is the source of truth: change a default and this fails until the build agrees.
import { test } from "node:test"
import assert from "node:assert/strict"
import { join } from "node:path"
import { pathToFileURL } from "node:url"
import { renderedClassLists } from "./cases.mjs"
import { expectedColour, tokenOf } from "./expect.mjs"
import { resolveColours } from "./resolve.mjs"
import { compiledFor, pkgDir, VERSIONS } from "./shared.mjs"

const { TOKENS, normaliseDefault } = await import(pathToFileURL(join(pkgDir, "scripts/tokens.spec.mjs")).href)
const { tk } = await import(pathToFileURL(join(pkgDir, "dist/tokens.js")).href)

/** Light and dark default of a token, each as `{ path, opacity }`. */
function pairOf(name) {
  const [light, dark = light] = TOKENS[name]
  return { light: normaliseDefault(light), dark: normaliseDefault(dark) }
}

/** Colour classes that are no token: a part may draw nothing but these outside the tokens. */
const NOT_TOKENS = new Set(["border-transparent", "bg-transparent"])

for (const version of VERSIONS) {
  test(`Tailwind ${version}: every token class resolves to its token's default, in light and in dark`, async () => {
    const compiled = await compiledFor(version)
    const wrong = Object.entries(tk).flatMap(([constant, classes]) =>
      classes.split(" ").flatMap((cls) => {
        const token = tokenOf(cls)
        if (token === undefined) return [`${constant}: ${cls} is not a token class`]
        const colour = Object.values(resolveColours(compiled.get(cls)))[0]
        const want = expectedColour(compiled, token, pairOf(token.name))
        return colour === want ? [] : [`${constant} ${cls}: resolves to ${colour}, its default is ${want}`]
      }),
    )
    assert.deepEqual(wrong, [])
  })

  test(`Tailwind ${version}: every colour a part draws on the fixture page comes from a token`, async () => {
    const compiled = await compiledFor(version)
    const classes = new Set(renderedClassLists().flatMap((c) => c.elements.flat()))
    const stray = [...classes].filter((cls) => tokenOf(cls) === undefined && !NOT_TOKENS.has(cls) && Object.keys(resolveColours(compiled.get(cls))).length > 0)
    assert.deepEqual(stray, [])
  })
}
