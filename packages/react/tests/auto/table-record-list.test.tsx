import React from "react"
import { describe, expect, it } from "vitest"
import { act } from "react-test-renderer"
import { useRecordList, type RecordList, type RecordListOptions } from "../../src/auto/table/use-record-list.js"
import { USER_TOKEN, refusal, testField, testModel, testModels, type Answer, type Sent } from "./support.js"
import { advance, flush, isolateEachTable, rowsServer, show, type Row } from "./table-support.js"

/**
 * The list behind a table: the rows of one page, the count, and the paging, sort, search, filters
 * and selection that change what is asked for. Every read goes out as the signed-in person.
 */

isolateEachTable()

const POSTS: Row[] = [
  { id: "1", title: "Alpha", status: "draft", views: 5 },
  { id: "2", title: "Bravo", body: "mentions alpha", status: "live", views: 9 },
  { id: "3", title: "Charlie", status: "draft", views: 1 },
  { id: "4", title: "Delta", status: "live", views: 7 },
  { id: "5", title: "Echo alpha", status: "draft", views: 3 },
]

const MODELS = testModels(
  testModel({
    searchFields: ["title", "body", "views", "status"],
    defaultSort: { field: "title", direction: "asc" },
    fields: [
      testField({ name: "title", showInList: true, sortable: true }),
      testField({ name: "body", widget: "textarea" }),
      testField({ name: "status", widget: "select", filterable: true, options: { values: ["draft", "live"] } }),
      testField({ name: "views", widget: "number", sortable: true }),
    ],
  }),
)

const ids = (list: RecordList): unknown[] => list.rows.map((r) => r["id"])
const last = (sent: Sent[]): URLSearchParams => {
  const request = sent.filter((r) => r.url.pathname.endsWith("/posts")).at(-1)
  if (request === undefined) throw new Error("no read of posts was sent")
  return request.url.searchParams
}

/** Shows the hook and hands back a function that reads its newest result. */
async function showList(options: RecordListOptions = {}) {
  const probe: { list: RecordList | null } = { list: null }
  function Probe(): null {
    probe.list = useRecordList("posts", options)
    return null
  }
  const shown = await show(<Probe />, { models: MODELS, rules: [rowsServer("posts", POSTS)] })
  const now = (): RecordList => {
    if (probe.list === null) throw new Error("the hook did not run")
    return probe.list
  }
  const run = async (work: (list: RecordList) => void): Promise<void> => {
    await act(async () => { work(now()) })
    await flush()
  }
  return { ...shown, now, run }
}

describe("useRecordList", () => {
  it("reads the first page and the count, ordered by the model's default sort and then its key", async () => {
    const { now, sent } = await showList({ pageSize: 2 })
    expect(ids(now())).toEqual(["1", "2"])
    expect(now().count).toBe(5)
    expect(now().loading).toBe(false)
    expect(last(sent).get("order")).toBe("title.asc.nullslast,id.asc.nullslast")
    expect(last(sent).get("limit")).toBe("2")
  })

  it("pages forwards and back, and says when there is no more", async () => {
    const { now, run } = await showList({ pageSize: 2 })
    expect(now().hasPrevious).toBe(false)
    expect(now().hasNext).toBe(true)
    await run((l) => { l.setPage(1) })
    expect(ids(now())).toEqual(["3", "4"])
    await run((l) => { l.setPage(2) })
    expect(ids(now())).toEqual(["5"])
    expect(now().hasNext).toBe(false)
    await run((l) => { l.setPage(1) })
    expect(ids(now())).toEqual(["3", "4"])
    expect(now().page).toBe(1)
  })

  it("sorts by a column, then the other way, then back to the default", async () => {
    const { now, run, sent } = await showList({ pageSize: 5 })
    await run((l) => { l.toggleSort("views") })
    expect(ids(now())).toEqual(["3", "5", "1", "4", "2"])
    expect(now().sort).toEqual({ field: "views", direction: "asc" })
    expect(last(sent).get("order")).toBe("views.asc.nullslast,id.asc.nullslast")
    await run((l) => { l.toggleSort("views") })
    expect(ids(now())).toEqual(["2", "4", "1", "5", "3"])
    expect(now().sort).toEqual({ field: "views", direction: "desc" })
    await run((l) => { l.toggleSort("views") })
    expect(now().sort).toEqual({ field: "title", direction: "asc" })
  })

  it("starts in the order it is told to, ahead of the model's own", async () => {
    const { now } = await showList({ initialSort: { field: "views", direction: "desc" } })
    expect(now().sort).toEqual({ field: "views", direction: "desc" })
    expect(ids(now())[0]).toBe("2")
  })

  it("searches every searchable text field, leaves out the ones text cannot match, and goes back to page one", async () => {
    const { now, run, sent } = await showList({ pageSize: 2 })
    await run((l) => { l.setPage(1) })
    await run((l) => { l.setSearch("alpha") })
    await advance(300)
    expect(ids(now())).toEqual(["1", "2"])
    expect(now().page).toBe(0)
    expect(now().count).toBe(3)
    expect(last(sent).get("or")).toBe('(title.ilike."%alpha%",body.ilike."%alpha%")')
  })

  it("reads a search literally, so a percent sign or comma does not widen it", async () => {
    const { run, sent } = await showList()
    await run((l) => { l.setSearch("50%, _x") })
    await advance(300)
    // The percent and underscore are escaped for LIKE, and each backslash again for the quoted value.
    const literal = String.raw`"%50\\%, \\_x%"`
    expect(last(sent).get("or")).toBe(`(title.ilike.${literal},body.ilike.${literal})`)
  })

  it("waits for typing to stop before it reads, shows what was typed at once, and reads once", async () => {
    const { now, run, sent } = await showList()
    const before = sent.length
    await run((l) => { l.setSearch("a") })
    await run((l) => { l.setSearch("al") })
    expect(now().search).toBe("al")
    await advance(299)
    expect(sent.length).toBe(before)
    await advance(1)
    expect(sent.length).toBe(before + 1)
    expect(last(sent).get("or")).toBe('(title.ilike."%al%",body.ilike."%al%")')
  })

  it("starts again at the first page as soon as the text changes, not when the read is made", async () => {
    const { now, run } = await showList({ pageSize: 2 })
    await run((l) => { l.setPage(1) })
    await run((l) => { l.setSearch("a") })
    expect(now().page).toBe(0)
  })

  it("shows the answer to the newest search, though an older one lands last", async () => {
    let release: (r: Response) => void = () => undefined
    const older: Answer = ({ url }) => (url.searchParams.get("or")?.includes("alp") === true ? new Promise<Response>((resolve) => { release = resolve }) : null)
    const probe: { list: RecordList | null } = { list: null }
    function Probe(): null {
      probe.list = useRecordList("posts", {})
      return null
    }
    await show(<Probe />, { models: MODELS, rules: [older, rowsServer("posts", POSTS)] })
    const search = async (text: string): Promise<void> => {
      await act(async () => { probe.list?.setSearch(text) })
      await advance(300)
    }
    await search("alp")
    await search("bra")
    expect(probe.list?.rows.map((r) => r["id"])).toEqual(["2"])
    release(Response.json([{ id: "1", title: "Alpha" }], { headers: { "Content-Range": "0-0/1" } }))
    await flush()
    expect(probe.list?.rows.map((r) => r["id"])).toEqual(["2"])
  })

  it("filters on a field, together with the filter it was started with, and clears it again", async () => {
    const { now, run, sent } = await showList({ filter: { status: "draft" } })
    expect(ids(now())).toEqual(["1", "3", "5"])
    await run((l) => { l.setFilter("views", 5) })
    expect(ids(now())).toEqual(["1"])
    expect(last(sent).get("views")).toBe("eq.5")
    await run((l) => { l.setFilter("views", undefined) })
    expect(ids(now())).toEqual(["1", "3", "5"])
  })

  it("selects rows, selects the whole page, and forgets the selection when the page changes", async () => {
    const { now, run } = await showList({ pageSize: 2 })
    await run((l) => { l.selection.toggle(l.rows[1] ?? {}) })
    expect(now().selection.selectedRows.map((r) => r["id"])).toEqual(["2"])
    expect(now().selection.isSelected(now().rows[1] ?? {})).toBe(true)
    expect(now().selection.allSelected).toBe(false)
    await run((l) => { l.selection.toggleAll() })
    expect(now().selection.selectedRows).toHaveLength(2)
    expect(now().selection.allSelected).toBe(true)
    await run((l) => { l.selection.toggleAll() })
    expect(now().selection.selectedRows).toHaveLength(0)
    await run((l) => { l.selection.toggle(l.rows[0] ?? {}) })
    await run((l) => { l.setPage(1) })
    expect(now().selection.selectedRows).toHaveLength(0)
  })

  it("forgets the selection when the search changes, even for a row still on the page", async () => {
    const { now, run } = await showList()
    await run((l) => { l.selection.toggle(l.rows[0] ?? {}) })
    expect(now().selection.selectedRows.map((r) => r["id"])).toEqual(["1"])
    await run((l) => { l.setSearch("alpha") })
    await advance(300)
    expect(ids(now())).toContain("1")
    expect(now().selection.selectedRows).toEqual([])
  })

  it("keys a row on every column of a composite key", async () => {
    const probe: { list: RecordList | null } = { list: null }
    function Probe(): null {
      probe.list = useRecordList("posts", {})
      return null
    }
    const models = testModels(testModel({ primaryKey: ["a", "b"] }))
    const rows: Row[] = [{ a: 1, b: 1 }, { a: 1, b: 2 }]
    await show(<Probe />, { models, rules: [rowsServer("posts", rows)] })
    const list = probe.list
    if (list === null) throw new Error("the hook did not run")
    await act(async () => { list.selection.toggle(rows[0] ?? {}) })
    expect(probe.list?.selection.selectedRows).toEqual([{ a: 1, b: 1 }])
  })

  it("asks as the signed-in person, and says why when the rules refuse", async () => {
    const probe: { list: RecordList | null } = { list: null }
    function Probe(): null {
      probe.list = useRecordList("posts", {})
      return null
    }
    const { sent } = await show(<Probe />, { models: MODELS, rules: [() => refusal(403, "permission denied for table posts")] })
    expect(sent.length).toBeGreaterThan(0)
    expect(sent.every((r) => r.authorization === `Bearer ${USER_TOKEN}`)).toBe(true)
    expect(probe.list?.error?.message).toContain("permission denied for table posts")
    expect(probe.list?.rows).toEqual([])
  })

  it("shows only the rows the person's rules let through", async () => {
    const mine = POSTS.filter((p) => p["status"] === "live")
    const { now } = await (async () => {
      const probe: { list: RecordList | null } = { list: null }
      function Probe(): null {
        probe.list = useRecordList("posts", {})
        return null
      }
      await show(<Probe />, { models: MODELS, rules: [rowsServer("posts", mine)] })
      return { now: () => probe.list }
    })()
    expect(now()?.rows.map((r) => r["id"])).toEqual(["2", "4"])
    expect(now()?.count).toBe(2)
  })

  it("names the fix when the table is not in the model details", async () => {
    function Probe(): null {
      useRecordList("nope", {})
      return null
    }
    await expect(show(<Probe />, { models: MODELS })).rejects.toThrow(/not in the model details/)
  })
})
