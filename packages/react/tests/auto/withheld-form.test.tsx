// @vitest-environment jsdom
import React from "react"
import { describe, expect, it } from "vitest"
import { AutoForm } from "../../src/auto/form/AutoForm.js"
import { probeParts } from "./probe-parts.js"
import { A_POST, postsServer, probeForm, showForm, type PostsServerOptions } from "./form-support.js"
import { click, elementOf, field, isolateEachTest, maskedBy, partOf, type, type Answer } from "./support.js"

/** A value the server withheld is drawn as a padlock in the form, locked, and never sent on a save. */

isolateEachTest()

const ROW = { ...A_POST, body: null }

/** The posts server answering a read of `ROW` with the masked-fields header `header`, or none. */
function withheld(header: string | null): PostsServerOptions {
  const read: Answer = ({ url, method }) => (method === "GET" && url.pathname.endsWith("/posts") ? Response.json([ROW]) : null)
  return { rows: [ROW], rules: header === null ? [] : [maskedBy(header, read)] }
}

const padlock = (scope: ParentNode): HTMLElement | null => scope.querySelector("[aria-label^='Hidden by a field access rule']")

describe("an input for a withheld value", () => {
  it("draws the padlock in place of the input, and no box to type in", async () => {
    const { container } = await showForm(<AutoForm model="posts" id="p1" />, withheld("body=identity"))
    expect(padlock(container)?.getAttribute("aria-label")).toBe("Hidden by a field access rule")
    expect(container.querySelector("textarea")).toBeNull()
    expect(field(container, "body")).toBe(padlock(container))
    expect(container.textContent).toContain("Body")
    expect(elementOf(container, "#field-title", HTMLInputElement).readOnly).toBe(false)
  })

  it("says hidden or empty where the rule reads the row", async () => {
    const { container } = await showForm(<AutoForm model="posts" id="p1" />, withheld("body=row"))
    expect(padlock(container)?.getAttribute("aria-label")).toBe("Hidden by a field access rule, or empty")
  })

  it("keeps a value that came back as an input, even in a column the server named", async () => {
    const { container } = await showForm(<AutoForm model="posts" id="p1" />, withheld("title=identity"))
    expect(elementOf(container, "#field-title", HTMLInputElement).value).toBe("Hello")
    expect(padlock(container)).toBeNull()
  })

  it("changes nothing when the server names no column", async () => {
    const { container } = await showForm(<AutoForm model="posts" id="p1" />, withheld(null))
    expect(padlock(container)).toBeNull()
    expect(container.querySelector("textarea")).not.toBeNull()
  })

  it("gives the padlock the withheld class, and draws it through the padlock part", async () => {
    const { container } = await showForm(<AutoForm model="posts" id="p1" classNames={{ fieldParts: { withheld: "slot-withheld" } }} />, withheld("body=identity"))
    expect(padlock(container)?.classList.contains("slot-withheld")).toBe(true)
    expect(partOf(padlock(container))).toBe("WithheldValue")
  })

  it("is drawn through a swapped padlock part", async () => {
    const { container } = await showForm(<AutoForm model="posts" id="p1" />, { ...withheld("body=identity"), parts: probeParts })
    expect(container.querySelector("[data-swapped=WithheldValue]")).not.toBeNull()
  })
})

describe("a save of a record with a withheld value", () => {
  it("does not send the withheld field with the ones that changed", async () => {
    const { container, writes } = await showForm(<AutoForm model="posts" id="p1" />, withheld("body=identity"))
    await type(elementOf(container, "#field-title", HTMLInputElement), "Hi")
    await click(elementOf(container, "button[type=submit]", HTMLButtonElement))
    expect(writes).toHaveLength(1)
    expect(writes[0]?.body).toEqual({ title: "Hi" })
  })

  it("does not send a withheld field something else set, so there is nothing to save", async () => {
    const { writes } = postsServer(withheld("body=identity"))
    const form = await probeForm("posts", { id: "p1" })
    expect(Object.keys(form.now().withheld)).toEqual(["body"])
    form.now().setValue("body", "typed anyway")
    expect(form.now().hasChanges).toBe(false)
    const result = await form.now().save()
    expect(result.ok && result.sent).toBe(false)
    expect(writes).toEqual([])
  })

  it("draws the padlock for a linked record whose key column is the one named", async () => {
    const read: Answer = ({ url, method }) => (method === "GET" && url.pathname.endsWith("/posts") ? Response.json([{ ...A_POST, author_id: null }]) : null)
    const { container } = await showForm(<AutoForm model="posts" id="p1" />, { rows: [{ ...A_POST, author_id: null }], rules: [maskedBy("author_id=identity", read)] })
    expect(padlock(container)?.getAttribute("aria-label")).toBe("Hidden by a field access rule")
    expect(field(container, "author")).toBe(padlock(container))
  })

  it("hands a custom form the columns the server named", async () => {
    postsServer(withheld("body=identity, views=row"))
    const form = await probeForm("posts", { id: "p1" })
    expect(form.now().maskedFields).toEqual([{ column: "body", scope: "identity" }, { column: "views", scope: "row" }])
  })
})
