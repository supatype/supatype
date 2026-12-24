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

/** A document an API client could write: a node type no editor registers. */
const UNKNOWN_NODE = {
  root: {
    type: "root", version: 1, direction: null, format: "", indent: 0,
    children: [{ type: "made-up-callout", version: 1, direction: null, format: "", indent: 0, children: [] }],
  },
}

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

for (const { name, document } of fixtures) {
  test(`${name} comes back byte-identical`, async () => {
    const { saved, changes } = await load(document)
    assert.equal(saved, JSON.stringify(document))
    assert.deepEqual(changes, [], "loading the document reported an edit")
  })
}

test("a document holding a node the editor cannot show is locked and never saved over", async () => {
  const { editable, notice, changes } = await load(UNKNOWN_NODE)
  assert.equal(editable, "false")
  assert.equal(notice, editorPackage.UNREADABLE_NOTICE)
  assert.deepEqual(changes, [])
})

for (const [name, value] of [["text, not a document", "# A heading in Markdown"], ["an object with no root", { en: "Hello" }], ["a root that is not an object", { root: "x" }]]) {
  test(`a value that is ${name} is locked and never saved over, not opened empty`, async () => {
    const { editable, notice, changes } = await load(value)
    assert.equal(editable, "false")
    assert.equal(notice, editorPackage.UNREADABLE_NOTICE)
    assert.deepEqual(changes, [])
  })
}

for (const [name, value] of [["missing", undefined], ["null", null], ["empty text", ""]]) {
  test(`a value that is ${name} opens an empty document to type in`, async () => {
    const { editable, notice } = await load(value)
    assert.equal(editable, "true")
    assert.equal(notice, null)
  })
}
