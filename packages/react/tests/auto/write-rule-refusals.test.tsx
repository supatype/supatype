// @vitest-environment jsdom
import React from "react"
import { describe, expect, it } from "vitest"
import { AutoForm } from "../../src/auto/form/AutoForm.js"
import { click, elementOf, isolateEachTest, type } from "./support.js"
import { A_POST, refusedWith, showForm } from "./form-support.js"

isolateEachTest()

// A write rule's refusal (SQLSTATE 42501 with the rule's code in the DETAIL) is told in plain words: beside
// the field it names, or on the form alone when it names a record.

const detail = (code: string, rest: Record<string, unknown>) => JSON.stringify({ code, table: "posts", ...rest })
const refuse = (message: string, code: string, rest: Record<string, unknown>) => () => refusedWith(403, { code: "42501", message, details: detail(code, rest) })

async function saveRefused(onWrite: () => Response, id?: string) {
  const form = await showForm(<AutoForm model="posts" {...(id !== undefined && { id })} />, { rows: [A_POST], onWrite })
  await type(elementOf(form.container, "input#field-title", HTMLInputElement), "Hi")
  await click(elementOf(form.container, "button[type=submit]", HTMLButtonElement))
  return form.container
}

describe("AutoForm: a write rule's refusal", () => {
  it("says an immutable column cannot be changed, beside the field", async () => {
    const container = await saveRefused(refuse('column "title" of "public.posts" cannot be changed after the row is created', "immutable_column", { column: "title" }), "p1")
    expect(container.querySelector("#field-title-error")?.textContent).toBe("cannot be changed once the record exists")
    expect(container.querySelector("[role=alert]")?.textContent).toBe("Title cannot be changed once the record exists.")
  })

  it("says a column must match the record it belongs to", async () => {
    const container = await saveRefused(refuse('column "title" of "public.posts" must match the row "author" points at', "inherit_mismatch", { column: "title" }))
    expect(container.querySelector("#field-title-error")?.textContent).toBe("must match the record it belongs to")
  })

  it("says a link to a record that is not there or cannot be seen, under the link's field", async () => {
    const container = await saveRefused(refuse('column "author_id" of "public.posts" names a row that does not exist or cannot be read', "parent_not_visible", { column: "author_id" }))
    expect(container.querySelector("#field-author-error")?.textContent).toBe("points to a record that does not exist or that you cannot see")
  })

  it("says a record that is gone or hidden on the form alone, in plain words", async () => {
    const container = await saveRefused(refuse('record p1 of "public.posts" does not exist or cannot be read', "record_not_visible", { key: "p1" }), "p1")
    expect(container.querySelector("[role=alert]")?.textContent).toBe("This record does not exist, or you cannot read it.")
    expect(container.querySelector("[id$=-error]")).toBeNull()
  })
})
