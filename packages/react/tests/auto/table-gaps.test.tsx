// @vitest-environment jsdom
import React from "react"
import { isJsonObject } from "@supatype/common/record-checks"
import { describe, expect, it } from "vitest"
import { AutoTable, type AutoTableProps } from "../../src/auto/table/AutoTable.js"
import { useRecordList } from "../../src/auto/table/use-record-list.js"
import { bodyColumn, bodyRows, filterSelects, headers, navigation, rowsServer, show, sortMarks, statusText, type Row } from "./table-support.js"
import { click, isolateEachTest, maskedBy, testField, testModel, testModels, type Answer, type Sent } from "./support.js"

/** A linked record's field as a column, every row at once, filter controls off, and typed rows. */

isolateEachTest()

const AUTHORS: Row[] = [
  { id: "a1", name: "Ada", born_year: 1815 },
  { id: "a2", name: "Bo", born_year: 1900 },
]

const POSTS: Row[] = [
  { id: "1", title: "Alpha", status: "draft", author_id: "a1", editor_id: "a2" },
  { id: "2", title: "Bravo", status: "live", author_id: "a2", editor_id: "a1" },
  { id: "3", title: "Charlie", status: "draft", author_id: null, editor_id: null },
]

const belongsTo = (name: string, label: string, target: string) =>
  testField({ name, label, widget: "relation", filterable: true, options: { target, cardinality: "belongsTo", foreignKey: name } })

/** The shape the schema engine writes: a belongs-to field is named after its key column; a hasOne has no column. */
const MODELS = testModels(
  testModel({
    listColumns: ["title", "status"],
    searchFields: ["title"],
    fields: [
      testField({ name: "title", label: "Headline", showInList: true, sortable: true }),
      testField({ name: "status", label: "State", widget: "select", showInList: true, filterable: true, options: { values: ["draft", "live"] } }),
      testField({ name: "rating", label: "Rating", widget: "select", filterable: true, options: { values: ["low", "high"] } }),
      belongsTo("author_id", "Author", "author"),
      belongsTo("editor_id", "Editor", "author"),
      belongsTo("owner_id", "Owner", "users"),
      testField({ name: "profile", label: "Profile", widget: "relation", options: { target: "author", cardinality: "hasOne" } }),
      testField({ name: "tags", label: "Tags", widget: "multirelation", options: { target: "tag", cardinality: "hasMany" } }),
    ],
  }),
  testModel({
    name: "author",
    tableName: "author",
    label: "Author",
    labelPlural: "Authors",
    fields: [
      testField({ name: "name", label: "Name" }),
      testField({ name: "born_year", label: "Born", widget: "number" }),
      testField({ name: "bio", label: "Bio", widget: "relation", options: { target: "post", cardinality: "hasOne" } }),
      testField({ name: "tags", label: "Tags", widget: "multirelation", options: { target: "tag", cardinality: "hasMany" } }),
    ],
  }),
)

const server: Answer = rowsServer("posts", POSTS, { author: AUTHORS })

function showTable(props: Partial<AutoTableProps> = {}, rules: Answer[] = [server]) {
  return show(<AutoTable model="posts" searchable={false} {...props} />, { models: MODELS, rules })
}

const reads = (sent: Sent[]): Sent[] => sent.filter((r) => r.method === "GET" && r.url.pathname.endsWith("/posts"))
const selectOf = (sent: Sent[]): string | null => reads(sent).at(-1)?.url.searchParams.get("select") ?? null
const EMBED = "author_id__linked:author!author_id"

describe("a linked record's field as a column", () => {
  it("asks for the linked field in the same read, headed by the linked field's label", async () => {
    const { container, sent } = await showTable({ columns: ["title", "author_id.name"] })
    expect(selectOf(sent)).toBe(`title,id,${EMBED}(name)`)
    expect(headers(container)).toEqual(["Headline", "Name"])
    expect(bodyColumn(container, 1)).toEqual(["Ada", "Bo", "-"])
  })

  it("draws the cell the linked field's kind gets in its own table", async () => {
    const { container } = await showTable({ columns: ["author_id.born_year"] })
    expect(bodyColumn(container, 0)).toEqual(["1815", "1900", "-"])
  })

  it("reads two fields of one linked record through one embed", async () => {
    const { container, sent } = await showTable({ columns: ["author_id.name", "author_id.born_year"] })
    expect(selectOf(sent)).toBe(`id,${EMBED}(name,born_year)`)
    expect(bodyColumn(container, 1)).toEqual(["1815", "1900", "-"])
  })

  it("takes the dotted name in the object form, under the app's own heading", async () => {
    const { container } = await showTable({ columns: [{ header: "Writer", field: "author_id.name" }] })
    expect(headers(container)).toEqual(["Writer"])
    expect(bodyColumn(container, 0)).toEqual(["Ada", "Bo", "-"])
  })

  it("draws the key and the linked name side by side, the key under its own name", async () => {
    const { container, sent } = await showTable({ columns: ["author_id", "author_id.name"] })
    expect(selectOf(sent)).toBe(`author_id,id,${EMBED}(name)`)
    expect(bodyColumn(container, 0)).toEqual(["a1", "a2", "-"])
    expect(bodyColumn(container, 1)).toEqual(["Ada", "Bo", "-"])
  })

  it("keeps the key on the row a drawn column and a click are given, in a read of every column", async () => {
    const clicked: Row[] = []
    const render = (row: Row): string => `${String(row["author_id"])}/${JSON.stringify(row["author_id__linked"])}`
    const { container, sent } = await showTable({ columns: ["author_id.name", { header: "Any", render }], onClick: (row) => { clicked.push(row) } })
    expect(selectOf(sent)).toBe(`*,${EMBED}(name)`)
    expect(bodyColumn(container, 1)).toEqual(['a1/{"name":"Ada"}', 'a2/{"name":"Bo"}', "null/null"])
    const first = bodyRows(container)[0]
    if (first === undefined) throw new Error("no row")
    await click(first)
    expect(clicked[0]?.["author_id"]).toBe("a1")
  })

  it("reads two relations to one table each from its own row, with headings that tell them apart", async () => {
    const { container, sent } = await showTable({ columns: ["author_id.name", "editor_id.name"] })
    expect(selectOf(sent)).toBe(`id,${EMBED}(name),editor_id__linked:author!editor_id(name)`)
    expect(headers(container)).toEqual(["Author name", "Editor name"])
    expect(bodyColumn(container, 0)).toEqual(["Ada", "Bo", "-"])
    expect(bodyColumn(container, 1)).toEqual(["Bo", "Ada", "-"])
  })

  it("never changes a heading the app wrote", async () => {
    const { container } = await showTable({ columns: [{ header: "Name", field: "author_id.name" }, "editor_id.name"] })
    expect(headers(container)).toEqual(["Name", "Editor name"])
  })

  it("is not sortable", async () => {
    const { container } = await showTable({ columns: ["author_id.name"] })
    expect(container.querySelectorAll("th button")).toHaveLength(0)
    expect(sortMarks(container)).toEqual([undefined])
  })

  it("draws a linked value the server withheld, which arrives empty, as empty, with no padlock", async () => {
    const withheld: Answer = ({ url }) => (url.pathname.endsWith("/rest/v1/posts") ? Response.json([{ id: "1", author_id__linked: { name: null } }]) : null)
    const { container } = await showTable({ columns: ["author_id.name"] }, [maskedBy("author_id.name=identity", withheld)])
    expect(bodyColumn(container, 0)).toEqual(["-"])
    expect(container.querySelector("[data-part=WithheldValue]")).toBeNull()
  })

  it("names the fix for a name with more than one dot", async () => {
    await expect(showTable({ columns: ["author_id.name.first"] })).rejects.toThrow(/goes further than one relation/)
  })

  it("names the fix when the first part is not a belongs-to relation", async () => {
    for (const name of ["title", "profile", "tags"]) {
      await expect(showTable({ columns: [`${name}.name`] })).rejects.toThrow(new RegExp(`"${name}", which is not a belongs-to relation of Post`))
    }
  })

  it("names the fix when the first part is not a field, or the linked field is unknown", async () => {
    await expect(showTable({ columns: ["nope.name"] })).rejects.toThrow(/not a field of Post/)
    await expect(showTable({ columns: ["author_id.nope"] })).rejects.toThrow(/"author_id.nope" is not a field of author/)
  })

  it("refuses a linked field that is a relation with no column of its own", async () => {
    await expect(showTable({ columns: ["author_id.bio"] })).rejects.toThrow(/no column of its own on author/)
    await expect(showTable({ columns: ["author_id.tags"] })).rejects.toThrow(/no column of its own on author/)
  })

  it("says linked columns to a table that is not a model are not supported, without telling the person to generate", async () => {
    const failure = await showTable({ columns: ["owner_id.name"] }).then(() => "", (error: unknown) => (error instanceof Error ? error.message : ""))
    expect(failure).toMatch(/not supported/)
    expect(failure).not.toMatch(/generate/)
  })
})

/** The server's answer with only the first `cap` rows, as a limit on one read does, and the whole count. */
function capped(answer: Answer, cap: number): Answer {
  return (request, init) => {
    const reply = answer(request, init)
    if (reply === null) return null
    return Promise.resolve(reply).then(async (whole) => {
      const body: unknown = await whole.json()
      const rows = Array.isArray(body) ? body.filter(isJsonObject) : []
      return Response.json(rows.slice(0, cap), { headers: { "Content-Range": `0-${cap - 1}/${rows.length}` } })
    })
  }
}

describe("showing every row", () => {
  const many: Row[] = Array.from({ length: 25 }, (_, i) => ({ id: String(i + 1), title: `Row ${String(i + 1).padStart(2, "0")}` }))

  async function showMany(props: Partial<AutoTableProps>, rule: Answer = rowsServer("posts", many)) {
    const counts: (string | null)[] = []
    const watch: Answer = (_request, init) => { counts.push(new Headers(init?.headers).get("Prefer")); return null }
    const shown = await showTable(props, [watch, rule])
    return { ...shown, counts }
  }

  it("reads once, with no limit and no offset, still counts, and draws no pager", async () => {
    const { container, sent, counts } = await showMany({ paginate: false })
    expect(reads(sent)).toHaveLength(1)
    const params = reads(sent)[0]?.url.searchParams
    expect([params?.get("limit"), params?.get("offset")]).toEqual([null, null])
    expect(counts.some((value) => value?.includes("count=exact") === true)).toBe(true)
    expect(bodyColumn(container, 0)).toHaveLength(25)
    expect(navigation(container)).toBeNull()
    expect(statusText(container)).toBeNull()
  })

  it("is a page at a time, counted, by default", async () => {
    const { container, sent, counts } = await showMany({})
    expect(reads(sent)[0]?.url.searchParams.get("limit")).toBe("20")
    expect(counts.some((value) => value?.includes("count=exact") === true)).toBe(true)
    expect(navigation(container)).not.toBeNull()
  })

  it("says how many are shown of how many when the server cut the read short", async () => {
    const { container } = await showMany({ paginate: false }, capped(rowsServer("posts", many), 10))
    expect(bodyColumn(container, 0)).toHaveLength(10)
    expect(statusText(container)).toBe("Showing the first 10 of 25. The server limits one read to 10 rows.")
  })

  it("tells the hook's user the page size is null and the read was cut short", async () => {
    let seen: { pageSize: number | null; truncated: boolean; count: number | null } | null = null
    function Probe(): null {
      const list = useRecordList("posts", { paginate: false })
      seen = { pageSize: list.pageSize, truncated: list.truncated, count: list.count }
      return null
    }
    await show(<Probe />, { models: MODELS, rules: [capped(rowsServer("posts", many), 10)] })
    expect(seen).toEqual({ pageSize: null, truncated: true, count: 25 })
  })
})

describe("filter controls", () => {
  it("are on for each filterable field with a fixed set of values by default", async () => {
    const { container } = await showTable()
    expect(filterSelects(container)).toHaveLength(2)
  })

  it("are all hidden with false", async () => {
    const { container } = await showTable({ filterable: false })
    expect(filterSelects(container)).toHaveLength(0)
  })

  it("stay only for the named fields", async () => {
    const { container } = await showTable({ filterable: ["status"] })
    expect(filterSelects(container).map((el) => el.getAttribute("aria-label"))).toEqual(["Filter by State"])
  })

  it("name the fix for a name that is not a field", async () => {
    await expect(showTable({ filterable: ["nope"] })).rejects.toThrow(/"nope" is not a field of Post/)
  })

  it("name the fields that can have a control for a field that exists and cannot", async () => {
    await expect(showTable({ filterable: ["title", "author_id"] })).rejects.toThrow(/"title", "author_id" cannot have a control on Post. Fields that can: status, rating/)
  })
})
