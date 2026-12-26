// The rich text renderers in @supatype/common are tested against fixtures of saved Lexical JSON.
// This keeps those fixtures honest: it builds every document with the Lexical version and node set
// the editor uses, then loads it into the mounted editor and reads it back, because the editor's
// first render adds what Lexical works out from the page (a list's text format, for one). The
// result is what the editor saves, and the test fails when the committed JSON differs, so a Lexical
// upgrade that changes what gets saved shows up here instead of as a blank paragraph on someone's
// site.
//
// Run with WRITE_LEXICAL_FIXTURES=1 to regenerate the file after an intended change.
import { test } from "node:test"
import assert from "node:assert/strict"
import { readFileSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { editorPackage, lexicalOf, mount, pkgDir, settle } from "./dom.mjs"
import { buildLexicalDocuments, buildLocalizedDocuments } from "./lexical-documents.mjs"

const FIXTURE_DIR = join(pkgDir, "../common/tests/fixtures")

/** `document` as the mounted editor holds it after loading it, or as built when the editor cannot read it. */
async function asTheEditorSavesIt(document) {
  const { host, unmount } = await mount({ value: document })
  await settle()
  const locked = host.querySelector("[role=status]") !== null
  const held = lexicalOf(host).getEditorState().toJSON()
  await unmount()
  return JSON.parse(JSON.stringify(locked ? document : held))
}

/** Compare `built` with the committed fixture file, or rewrite the file when regenerating. */
function assertMatchesFixture(file, built) {
  const path = join(FIXTURE_DIR, file)
  if (process.env["WRITE_LEXICAL_FIXTURES"] === "1") writeFileSync(path, `${JSON.stringify(built, null, 2)}\n`)
  assert.deepEqual(JSON.parse(readFileSync(path, "utf8")), built)
}

test("the renderer fixtures are what the editor saves", async () => {
  const built = {}
  for (const [name, document] of Object.entries(buildLexicalDocuments(editorPackage.EDITOR_NODES))) {
    built[name] = await asTheEditorSavesIt(document)
  }
  assertMatchesFixture("lexical-documents.json", built)
})

test("the localized renderer fixtures are what the editor saves in each locale", async () => {
  const built = {}
  for (const [name, locales] of Object.entries(buildLocalizedDocuments(editorPackage.EDITOR_NODES))) {
    built[name] = {}
    for (const [locale, document] of Object.entries(locales)) built[name][locale] = await asTheEditorSavesIt(document)
  }
  assertMatchesFixture("lexical-localized.json", built)
})
