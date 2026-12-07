// @vitest-environment jsdom
import React, { useState } from "react"
import { describe, expect, it } from "vitest"
import { AutoForm } from "../../src/auto/form/AutoForm.js"
import { AutoTable } from "../../src/auto/table/AutoTable.js"
import { SupatypeProvider } from "../../src/context.js"
import { AutoPartsProvider } from "../../src/auto/parts.js"
import { bodyColumn, rowsServer, type Row } from "./table-support.js"
import { click, elementOf, field, isolateEachTest, mount, settle, stubServer, testClient, testField, testModel, testModels, type, type Answer } from "./support.js"
import { markedParts } from "./marked-parts.js"

/**
 * The two-line page: a table and a form of the same model under one provider, with no live
 * connection. A record saved through the form shows on the table that was already drawn and on one
 * drawn afterwards, as the person expects of a page they did not wire up themselves.
 */

isolateEachTest()

const MODELS = testModels(
  testModel({
    listColumns: ["title"],
    defaultSort: { field: "title", direction: "asc" },
    fields: [testField({ name: "title", label: "Title", showInList: true, sortable: true, required: true })],
  }),
)

/** The row a write carries. */
function sentRow(init: RequestInit | undefined): Row {
  const body: unknown = typeof init?.body === "string" ? JSON.parse(init.body) : null
  return typeof body === "object" && body !== null ? Object.fromEntries(Object.entries(body)) : {}
}

/** A `posts` table that keeps what is written to it, so a read after a write sees the write. */
function keptPosts(rows: Row[]): Answer[] {
  const write: Answer = ({ url, method }, init) => {
    if (method !== "POST" || !url.pathname.endsWith("/posts")) return null
    rows.push({ id: String(rows.length + 1), ...sentRow(init) })
    return new Response(null, { status: 204 })
  }
  return [write, rowsServer("posts", rows)]
}

function Page({ client }: { client: ReturnType<typeof testClient> }): React.ReactElement {
  const [later, setLater] = useState(false)
  return (
    <SupatypeProvider client={client} models={MODELS}>
      <AutoPartsProvider parts={markedParts}>
        <div id="first"><AutoTable model="posts" /></div>
        <AutoForm model="posts" />
        <button type="button" id="draw-another" onClick={() => { setLater(true) }}>another</button>
        {later ? <div id="second"><AutoTable model="posts" /></div> : null}
      </AutoPartsProvider>
    </SupatypeProvider>
  )
}

async function savedThroughTheForm(title: string) {
  const rows: Row[] = [{ id: "1", title: "Alpha" }]
  stubServer(...keptPosts(rows))
  const view = await mount(<Page client={testClient()} />)
  await settle()
  const input = field(view.container, "title")
  if (!(input instanceof HTMLInputElement)) throw new Error("no title box")
  await type(input, title)
  await click(elementOf(view.container, "button[type=submit]", HTMLButtonElement))
  return view
}

const titlesIn = (scope: ParentNode, id: string): string[] => bodyColumn(elementOf(scope, `#${id}`, HTMLElement), 0)

describe("a table beside a form, without a live connection", () => {
  it("lists a record saved through the form on the table already drawn", async () => {
    const view = await savedThroughTheForm("Gamma")
    expect(titlesIn(view.container, "first")).toEqual(["Alpha", "Gamma"])
  })

  it("lists a record saved through the form on a table drawn afterwards", async () => {
    const view = await savedThroughTheForm("Gamma")
    await click(elementOf(view.container, "#draw-another", HTMLButtonElement))
    expect(titlesIn(view.container, "second")).toEqual(["Alpha", "Gamma"])
  })
})
