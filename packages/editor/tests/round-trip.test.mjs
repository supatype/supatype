// Every saved document the renderers are tested against, loaded into the mounted editor and read
// back: the editor must hand back exactly the JSON it was given, byte for byte, so opening and
// saving a record never rewrites a document nobody edited.
import { test } from "node:test"
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { editorPackage, lexicalOf, mount, pkgDir, settle } from "./dom.mjs"

const FIXTURE_DIR = join(pkgDir, "../common/tests/fixtures")

function readFixture(file) {
  return Object.entries(JSON.parse(readFileSync(join(FIXTURE_DIR, file), "utf8")))
}

/** Every fixture, each a saved document, named by its file, key and, for a localized one, locale. */
const fixtures = [
  ...["lexical-documents.json", "lexical-code-block.json"].flatMap((file) =>
    readFixture(file).map(([key, document]) => ({ name: `${file} ${key}`, document })),
  ),
  ...readFixture("lexical-localized.json").flatMap(([key, locales]) =>
    Object.entries(locales).map(([locale, document]) => ({ name: `lexical-localized.json ${key} ${locale}`, document })),
  ),
]

/** Fixtures holding a node type the editor does not register yet. */
const NOT_READABLE_YET = new Set(["lexical-code-block.json codeBlock"])

/** Mount the editor on `document` and report what it holds and whether it said anything changed. */
async function load(document) {
  const changes = []
  const { host, unmount } = await mount({ value: document, onChange: (json) => changes.push(json) })
  await settle()
  const saved = JSON.stringify(lexicalOf(host).getEditorState().toJSON())
  const editable = host.querySelector("[contenteditable]")?.getAttribute("contenteditable")
  const notice = host.querySelector("[role=status]")?.textContent ?? null
  await unmount()
  return { saved, editable, notice, changes }
}

for (const { name, document } of fixtures.filter((f) => !NOT_READABLE_YET.has(f.name))) {
  test(`${name} comes back byte-identical`, async () => {
    const { saved, changes } = await load(document)
    assert.equal(saved, JSON.stringify(document))
    assert.deepEqual(changes, [], "loading the document reported an edit")
  })
}

for (const { name, document } of fixtures.filter((f) => NOT_READABLE_YET.has(f.name))) {
  test(`${name} holds a node the editor cannot show, so it is locked and never saved over`, async () => {
    const { editable, notice, changes } = await load(document)
    assert.equal(editable, "false")
    assert.equal(notice, editorPackage.UNREADABLE_NOTICE)
    assert.deepEqual(changes, [])
  })
}
