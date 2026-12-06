// @vitest-environment jsdom
import React from "react"
import { describe, expect, it } from "vitest"
import { RelationInput } from "../../src/auto/inputs/RelationInput.js"
import { HasManyInput } from "../../src/auto/inputs/HasManyInput.js"
import { act, advance, button, click, elementOf, inputProps, isolateEachTest, key, partOf, settle, showInput, testField, testModel, testModels, type, type Answer, type Sent } from "./support.js"

/**
 * The linked record picker searches the other table on the server as the signed-in person and
 * loads more options on request, in an order that does not shift between pages. A person who
 * signs in has no table the app can read, so that link is an id typed or pasted.
 */

isolateEachTest()

const THINGS = Array.from({ length: 45 }, (_, i) => ({ code: `t${i + 1}`, name: `thing ${i + 1}` }))
const LOOSE = THINGS.map((t) => ({ id: t.code, name: t.name }))

/** `things` is a model keyed on `code`; `loose` is a table no model describes. */
const MODELS = testModels(testModel({ name: "thing", tableName: "things", primaryKey: ["code"], fields: [testField({ name: "code" }), testField({ name: "name" })] }))

function page(rows: readonly object[], url: URL): Response {
  const offset = Number(url.searchParams.get("offset") ?? "0")
  return Response.json(rows.slice(offset, offset + Number(url.searchParams.get("limit") ?? "1000")))
}

const tables: Answer = ({ url }) => {
  if (url.pathname.endsWith("/rest/v1/things")) return page(THINGS, url)
  if (url.pathname.endsWith("/rest/v1/loose")) return page(LOOSE, url)
  return null
}

const THING = testField({ name: "thing", label: "Thing", widget: "relation", options: { target: "things", displayField: "name" } })
const LOOSE_FIELD = testField({ name: "loose", label: "Loose", widget: "relation", options: { target: "loose", displayField: "name" } })

const optionLabels = (root: ParentNode): string[] =>
  Array.from(root.querySelectorAll("[role=option]")).map((o) => document.getElementById(o.getAttribute("aria-labelledby") ?? "")?.textContent ?? "")

const tableRequests = (sent: Sent[], table: string): Sent[] => sent.filter((r) => r.url.pathname.endsWith(`/rest/v1/${table}`))

async function openPicker(field = THING, value: unknown = null): Promise<{ container: HTMLElement; sent: Sent[]; onChange: ReturnType<typeof inputProps>["onChange"] }> {
  const p = inputProps(field, value)
  const { container, sent } = await showInput(<RelationInput {...p} />, { models: MODELS, rules: [tables] })
  await click(elementOf(container, "[role=combobox]", HTMLElement))
  await advance(50)
  return { container, sent, onChange: p.onChange }
}

async function search(container: HTMLElement, text: string): Promise<void> {
  await type(elementOf(container, "input[type=search]", HTMLInputElement), text)
  await advance(300, 1)
  await settle()
}

describe("the relation picker", () => {
  it("is a FieldFrame, opening on a Popover of ListButtons", async () => {
    const closed = await showInput(<RelationInput {...inputProps(THING)} />, { models: MODELS, rules: [tables] })
    expect(partOf(closed.container.querySelector("[role=combobox]"))).toBe("FieldFrame")
    const { container } = await openPicker()
    expect(container.querySelector("[data-part=Popover] [role=listbox]")).not.toBeNull()
    expect(Array.from(container.querySelectorAll("[role=option]")).map(partOf).every((p) => p === "ListButton")).toBe(true)
    expect(partOf(document.activeElement)).toBe("Input")
  })

  it("picks an option and closes", async () => {
    const { container, onChange } = await openPicker()
    const first = container.querySelector("[role=option]")
    if (!first) throw new Error("no options")
    await click(first)
    expect(onChange).toHaveBeenCalledWith("t1")
    expect(container.querySelector("[role=listbox]")).toBeNull()
  })

  // Escape did nothing: only a click outside closed the picker.
  it("closes on Escape and puts focus back on the field", async () => {
    const { container } = await openPicker()
    await key(elementOf(container, "input[type=search]", HTMLInputElement), "Escape")
    expect(container.querySelector("[role=listbox]")).toBeNull()
    expect(document.activeElement).toBe(container.querySelector("[role=combobox]"))
  })

  it("closes on a click outside it", async () => {
    const { container } = await openPicker()
    await act(() => { document.body.dispatchEvent(new MouseEvent("mousedown", { bubbles: true })) })
    await settle()
    expect(container.querySelector("[role=listbox]")).toBeNull()
  })

  it("views a picked record in a Modal named for it", async () => {
    const { container } = await showInput(<RelationInput {...inputProps(THING, "t1")} />, { models: MODELS, rules: [tables] })
    await click(button(container, "View record"))
    expect(document.body.querySelector("[data-part=Modal][role=dialog]")?.getAttribute("aria-label")).toBe("Thing: thing 1")
  })

  // Paged by offset, so the order must not shift between pages: unordered, Postgres may answer the
  // same rows on two pages and skip others.
  it("pages records in the order of the target model's primary key", async () => {
    const { sent } = await openPicker()
    expect(tableRequests(sent, "things").at(-1)?.url.searchParams.get("order")).toBe("code.asc.nullslast")
  })

  it("pages a table no model describes in its physical order", async () => {
    const { sent } = await openPicker(LOOSE_FIELD)
    expect(tableRequests(sent, "loose").at(-1)?.url.searchParams.get("order")).toBe("ctid.asc.nullslast")
  })

  it("reads only the columns it shows: the key and the label, as the model names them", async () => {
    const { sent } = await openPicker()
    expect(tableRequests(sent, "things").at(-1)?.url.searchParams.get("select")).toBe("code,name")
  })

  it("reads every column of a table no model describes, since it cannot know which there are", async () => {
    const { sent } = await openPicker(LOOSE_FIELD)
    expect(tableRequests(sent, "loose").at(-1)?.url.searchParams.get("select")).toBe("*")
  })

  it("reads only the key and label to name a picked record, and the whole row to preview it", async () => {
    const { container, sent } = await showInput(<RelationInput {...inputProps(THING, "t1")} />, { models: MODELS, rules: [tables] })
    expect(tableRequests(sent, "things")[0]?.url.searchParams.get("select")).toBe("code,name")
    await click(button(container, "View record"))
    expect(tableRequests(sent, "things").at(-1)?.url.searchParams.get("select")).toBe("*")
  })

  it("searches records with the typed text read literally", async () => {
    const { container, sent } = await openPicker()
    await search(container, "50%")
    expect(tableRequests(sent, "things").at(-1)?.url.searchParams.get("name")).toBe(String.raw`ilike.%50\%%`)
  })

  it("loads the next page of records on request", async () => {
    const { container, sent } = await openPicker()
    expect(optionLabels(container)).toHaveLength(30)
    await click(button(container, "Load more"))
    expect(tableRequests(sent, "things").at(-1)?.url.searchParams.get("offset")).toBe("30")
    expect(optionLabels(container)).toHaveLength(45)
    expect(Array.from(container.querySelectorAll("button")).some((b) => b.textContent === "Load more")).toBe(false)
  })
})

describe("the relation picker, answers that arrive late", () => {
  it("shows the newest search, even when an older one answers after it", async () => {
    let releaseOlder: (response: Response) => void = () => undefined
    const older = new Promise<Response>((resolve) => { releaseOlder = resolve })
    const slowFirst: Answer = ({ url }) => (url.pathname.endsWith("/rest/v1/things") && url.searchParams.get("name") === "ilike.%a%" ? older : null)
    const fastSecond: Answer = ({ url }) => (url.pathname.endsWith("/rest/v1/things") && url.searchParams.get("name") === "ilike.%ab%" ? Response.json([{ code: "n", name: "newest" }]) : null)
    const p = inputProps(THING)
    const { container } = await showInput(<RelationInput {...p} />, { models: MODELS, rules: [slowFirst, fastSecond, tables] })
    await click(elementOf(container, "[role=combobox]", HTMLElement))
    await advance(50)
    await search(container, "a")
    await search(container, "ab")
    expect(optionLabels(container)).toEqual(["newest"])
    releaseOlder(Response.json([{ code: "o", name: "older" }]))
    await advance(50)
    expect(optionLabels(container)).toEqual(["newest"])
  })

  it("asks for a page once when Load more is pressed twice before it answers", async () => {
    const { container, sent } = await openPicker()
    const more = button(container, "Load more")
    await act(() => { more.click(); more.click() })
    await settle()
    expect(tableRequests(sent, "things").filter((r) => r.url.searchParams.get("offset") === "30")).toHaveLength(1)
  })
})

describe("a link to a person who signs in", () => {
  const OWNER = testField({ name: "owner", label: "Owner", widget: "relation", options: { target: "supatype:user" } })

  it("asks for the id in an Input and sends no request", async () => {
    const p = inputProps(OWNER, null)
    const { container, sent } = await showInput(<RelationInput {...p} />, { rules: [tables] })
    const box = elementOf(container, "#field-owner", HTMLInputElement)
    expect(partOf(box)).toBe("Input")
    await type(box, " abc-123 ")
    expect(p.onChange).toHaveBeenLastCalledWith("abc-123")
    expect(sent).toHaveLength(0)
  })

  it("reads several ids of a many-link, separated by commas", async () => {
    const p = inputProps({ ...OWNER, widget: "multirelation" }, [])
    const { container } = await showInput(<RelationInput {...p} />)
    await type(elementOf(container, "#field-owner", HTMLInputElement), "a, b ,c")
    expect(p.onChange).toHaveBeenLastCalledWith(["a", "b", "c"])
  })
})

describe("the has-many input", () => {
  const POSTS = testField({ name: "posts", label: "Posts", widget: "multirelation", options: { target: "post", cardinality: "hasMany" } })
  const AUTHOR = testModel({ name: "Author", tableName: "author", fields: [testField({ name: "name" }), POSTS] })
  const POST = testModel({
    name: "Post",
    tableName: "post",
    fields: [
      testField({ name: "id" }),
      testField({ name: "title" }),
      testField({ name: "author_id", widget: "relation", options: { target: "author", cardinality: "belongsTo", foreignKey: "author_id" } }),
    ],
  })
  const serve: Answer = ({ url }) => {
    if (!url.pathname.endsWith("/rest/v1/post")) return null
    return Response.json([{ id: "p1", title: "Welcome" }, { id: "p2", title: "Second post" }])
  }

  async function renderPosts(): Promise<{ container: HTMLElement; sent: Sent[] }> {
    return showInput(<HasManyInput {...inputProps(POSTS, undefined, { record: { id: "a1", name: "Ada" } })} />, { models: testModels(AUTHOR, POST), rules: [serve] })
  }

  it("shows the rows that point at the record", async () => {
    const { container, sent } = await renderPosts()
    expect(sent.filter((r) => r.url.searchParams.get("author_id") === "eq.a1")).toHaveLength(1)
    expect(container.textContent).toContain("Welcome")
    expect(container.textContent).toContain("Second post")
    expect(container.textContent).not.toContain("None selected")
  })

  it("reads the keys and titles in one request, so naming the rows costs no second one", async () => {
    const { sent } = await renderPosts()
    const reads = tableRequests(sent, "post")
    expect(reads).toHaveLength(1)
    expect(reads[0]?.url.searchParams.get("select")).toBe("id,title")
    expect(reads[0]?.url.searchParams.get("author_id")).toBe("eq.a1")
  })

  it("reads at most a hundred rows, and says when there are more", async () => {
    const many: Answer = ({ url }) => (url.pathname.endsWith("/rest/v1/post") ? Response.json(Array.from({ length: 100 }, (_, i) => ({ id: `p${i}`, title: `Post ${i}` }))) : null)
    const { container, sent } = await showInput(<HasManyInput {...inputProps(POSTS, undefined, { record: { id: "a1" } })} />, { models: testModels(AUTHOR, POST), rules: [many] })
    expect(tableRequests(sent, "post")[0]?.url.searchParams.get("limit")).toBe("100")
    expect(container.textContent).toContain("Showing the first 100")
  })

  it("offers no picker, since the rows belong to the other side", async () => {
    const { container } = await renderPosts()
    expect(Array.from(container.querySelectorAll("button")).some((b) => b.textContent === "Add…")).toBe(false)
  })
})

describe("the preview of a linked record", () => {
  const SAVED_BODY = { root: { type: "root", version: 1, direction: null, format: "", indent: 0, children: [{ type: "paragraph", version: 1, direction: null, format: "", indent: 0, textFormat: 0, textStyle: "", children: [{ type: "text", version: 1, text: "Saved words", detail: 0, format: 0, mode: "normal", style: "" }] }] } }
  const FULL = testModel({
    name: "thing",
    tableName: "things",
    primaryKey: ["code"],
    fields: [
      testField({ name: "code" }),
      testField({ name: "name" }),
      testField({ name: "parent", label: "Parent", widget: "relation", options: { target: "things", cardinality: "belongsTo", foreignKey: "parent_code", displayField: "name" } }),
      testField({ name: "body", label: "Body", widget: "richtext" }),
      testField({ name: "live", label: "Live", widget: "boolean" }),
    ],
  })
  const row = { code: "t1", name: "thing 1", parent_code: "t2", body: SAVED_BODY, live: true }
  const serveRow: Answer = ({ url }) => (url.pathname.endsWith("/rest/v1/things") ? Response.json([row]) : null)

  async function preview(): Promise<{ container: HTMLElement; sent: Sent[] }> {
    const field = testField({ name: "thing", label: "Thing", widget: "relation", options: { target: "things", displayField: "name" } })
    const shown = await showInput(<RelationInput {...inputProps(field, "t1")} />, { models: testModels(FULL), rules: [serveRow] })
    await click(button(shown.container, "View record"))
    await settle()
    return shown
  }

  it("makes no lookup for a record it links to in turn", async () => {
    const { sent } = await preview()
    expect(sent.filter((r) => r.url.href.includes("t2"))).toEqual([])
  })

  it("draws no editor: rich text reads as its words, a link as its key, a flag as Yes", async () => {
    const { container } = await preview()
    expect(container.querySelector("[contenteditable]")).toBeNull()
    expect(container.textContent).toContain("Saved words")
    expect(container.textContent).toContain("t2")
    expect(container.textContent).toContain("Yes")
  })
})
