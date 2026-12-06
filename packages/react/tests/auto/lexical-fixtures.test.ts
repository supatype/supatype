import { readFileSync } from "node:fs"
import { fileURLToPath } from "node:url"
import { describe, expect, it } from "vitest"
import { EDITOR_NODES } from "../../src/auto/inputs/editors/rich-text-editor.js"
import { buildLexicalDocuments } from "./fixtures/lexical-documents.js"

/**
 * The rich text renderers in @supatype/common are tested against fixtures of saved Lexical JSON.
 * This keeps those fixtures honest for this editor too: it rebuilds every document with the node
 * set the rich text input registers and fails when the committed JSON differs, so a Lexical upgrade
 * that changes what gets saved shows up here and not as a blank paragraph on someone's site.
 */

const FIXTURE_PATH = fileURLToPath(new URL("../../../common/tests/fixtures/lexical-documents.json", import.meta.url))

describe("Lexical fixtures for the rich text renderers", () => {
  it("match what the rich text input's node set saves", () => {
    const built = buildLexicalDocuments(EDITOR_NODES)
    const committed: unknown = JSON.parse(readFileSync(FIXTURE_PATH, "utf8"))
    expect(committed).toEqual(built)
  })
})
