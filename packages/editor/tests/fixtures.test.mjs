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
import { buildLexicalDocuments } from "./lexical-documents.mjs"

const FIXTURE_PATH = join(pkgDir, "../common/tests/fixtures/lexical-documents.json")

/** `document` as the mounted editor holds it after loading it, or as built when the editor cannot read it. */
async function asTheEditorSavesIt(document) {
  const { host, unmount } = await mount({ value: document })
  await settle()
  const locked = host.querySelector("[role=status]") !== null
  const held = lexicalOf(host).getEditorState().toJSON()
  await unmount()
  return JSON.parse(JSON.stringify(locked ? document : held))
}

test("the renderer fixtures are what the editor saves", async () => {
  const built = {}
  for (const [name, document] of Object.entries(buildLexicalDocuments(editorPackage.EDITOR_NODES))) {
    built[name] = await asTheEditorSavesIt(document)
  }
  if (process.env["WRITE_LEXICAL_FIXTURES"] === "1") writeFileSync(FIXTURE_PATH, `${JSON.stringify(built, null, 2)}\n`)
  assert.deepEqual(JSON.parse(readFileSync(FIXTURE_PATH, "utf8")), built)
})
