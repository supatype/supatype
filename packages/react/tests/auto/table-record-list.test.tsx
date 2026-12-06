// @vitest-environment jsdom
import React from "react"
import { describe, expect, it, vi } from "vitest"
import { useRecordList, type RecordList, type RecordListOptions } from "../../src/auto/table/use-record-list.js"
import { USER_TOKEN, act, isolateEachTest, refusal, settle, testField, testModel, testModels, type Answer, type Sent } from "./support.js"
import { elapse, rowsServer, selectedColumns, show, type Row } from "./table-support.js"
import { createMockWebSocketClass, deliverInsert, subscribedChannels } from "../../../client/tests/helpers/mock-websocket.js"

/**
 * The list behind a table: the rows of one page, the count, and the paging, sort, search, filters
 * and selection that change what is asked for. Every read goes out as the signed-in person.
 */

isolateEachTest()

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
    await act(() => { work(now()) })
    await settle()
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
    await elapse(300)
    expect(ids(now())).toEqual(["1", "2"])
    expect(now().page).toBe(0)
    expect(now().count).toBe(3)
    expect(last(sent).get("or")).toBe('(title.ilike."%alpha%",body.ilike."%alpha%")')
  })

  it("reads a search literally, so a percent sign or comma does not widen it", async () => {
    const { run, sent } = await showList()
    await run((l) => { l.setSearch("50%, _x") })
    await elapse(300)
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
    await elapse(299)
    expect(sent.length).toBe(before)
    await elapse(1)
    expect(sent.length).toBe(before + 1)
    expect(last(sent).get("or")).toBe('(title.ilike."%al%",body.ilike."%al%")')
  })

  it("keeps the page the rows are from while typing, and starts again at the first page with the read", async () => {
    const { now, run } = await showList({ pageSize: 2 })
    await run((l) => { l.setPage(1) })
    await run((l) => { l.setSearch("a") })
    expect(now().page).toBe(1)
    expect(now().hasPrevious).toBe(true)
    await elapse(300)
    expect(now().page).toBe(0)
    expect(now().hasPrevious).toBe(false)
  })

  it("makes one read for a burst of typing on a later page, and that read is of the first page", async () => {
    const { run, sent } = await showList({ pageSize: 2 })
    await run((l) => { l.setPage(2) })
    const before = sent.length
    for (const text of ["a", "al", "alp"]) await run((l) => { l.setSearch(text) })
    await elapse(300)
    expect(sent.length).toBe(before + 1)
    expect(last(sent).get("offset")).toBe("0")
    expect(last(sent).get("or")).toContain("%alp%")
  })

  it("goes back to the first page when the order or a filter changes, with no read of the old page", async () => {
    const { now, run, sent } = await showList({ pageSize: 2 })
    await run((l) => { l.setPage(2) })
    const before = sent.length
    await run((l) => { l.toggleSort("views") })
    expect(now().page).toBe(0)
    expect(sent.length).toBe(before + 1)
    expect(last(sent).get("offset")).toBe("0")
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
      await act(() => { probe.list?.setSearch(text) })
      await elapse(300)
    }
    await search("alp")
    await search("bra")
    expect(probe.list?.rows.map((r) => r["id"])).toEqual(["2"])
    release(Response.json([{ id: "1", title: "Alpha" }], { headers: { "Content-Range": "0-0/1" } }))
    await settle()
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
    await elapse(300)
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
    await act(() => { list.selection.toggle(rows[0] ?? {}) })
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

  it("computes each row's key once for a set of rows", async () => {
    const { now, run } = await showList({ pageSize: 2 })
    expect(now().rowKeys).toEqual(["[\"1\"]", "[\"2\"]"])
    const before = now().rowKeys
    await run((l) => { l.selection.toggle(l.rows[0] ?? {}) })
    expect(now().rowKeys).toBe(before)
  })
})

describe("the columns a list reads", () => {
  const selectOf = (sent: Sent[]): string[] | null => {
    const request = sent.filter((r) => r.url.pathname.endsWith("/posts")).at(-1)
    if (request === undefined) throw new Error("no read of posts was sent")
    return selectedColumns(request.url)
  }

  it("asks for the shown columns and the key, and no others", async () => {
    const { sent, now } = await showList({ columns: ["views", "title"] })
    expect(selectOf(sent)).toEqual(["views", "title", "id"])
    expect(now().columns.map((c) => c.key)).toEqual(["views", "title"])
    expect(now().rows[0]).toEqual({ views: 5, title: "Alpha", id: "1" })
  })

  it("leaves out a column it was told to exclude", async () => {
    const { sent } = await showList({ excludeColumns: ["title"], columns: ["title", "views"] })
    expect(selectOf(sent)).toEqual(["views", "id"])
  })

  it("asks for the fields a drawn column names, and for every column when it names none", async () => {
    const named = await showList({ columns: ["title", { header: "Hits", render: () => null, fields: ["views"] }] })
    expect(selectOf(named.sent)).toEqual(["title", "views", "id"])
    const unnamed = await showList({ columns: ["title", { header: "Hits", render: () => null }] })
    expect(selectOf(unnamed.sent)).toBeNull()
  })
})

describe("a list that is live", () => {
  async function liveList(count = 1) {
    const { MockWebSocket, instances } = createMockWebSocketClass()
    vi.stubGlobal("WebSocket", MockWebSocket)
    const probe: { lists: RecordList[] } = { lists: [] }
    function Probe(): null {
      probe.lists = Array.from({ length: count }, () => useRecordList("posts", { live: true }))
      return null
    }
    const shown = await show(<Probe />, { models: MODELS, rules: [rowsServer("posts", POSTS)] })
    for (let i = 0; i < 20 && instances.length === 0; i++) await settle(1)
    const socket = instances[0]
    const channel = socket === undefined ? undefined : subscribedChannels(socket)[0]
    if (socket === undefined || channel === undefined) throw new Error("the list joined no channel")
    const change = async (id: number): Promise<void> => { await act(() => { deliverInsert(socket, channel, id) }) }
    const reads = (): number => shown.sent.filter((r) => r.method === "GET" && r.url.pathname.endsWith("/posts")).length
    return { ...shown, change, reads, instances }
  }

  it("reads once for a burst of changes, after they stop", async () => {
    const { change, reads } = await liveList()
    const before = reads()
    for (let i = 0; i < 20; i++) await change(i)
    expect(reads()).toBe(before)
    await elapse(250)
    expect(reads()).toBe(before + 1)
  })

  it("opens no connection when it is not live", async () => {
    const { MockWebSocket, instances } = createMockWebSocketClass()
    vi.stubGlobal("WebSocket", MockWebSocket)
    await showList()
    expect(instances).toHaveLength(0)
  })

  it("reads nothing after it is gone, for a change that came just before", async () => {
    const { change, reads, root } = await liveList()
    const before = reads()
    await change(1)
    await act(() => { root.unmount() })
    await elapse(250)
    expect(reads()).toBe(before)
  })

  it("lets two lists of the same table each hear the change", async () => {
    const { change, reads } = await liveList(2)
    const before = reads()
    await change(1)
    await elapse(250)
    expect(reads()).toBe(before + 2)
  })
})

describe("bulk actions on a list", () => {
  it("runs on the ticked rows, then unticks them and reads again", async () => {
    const { now, run, sent } = await showList({ pageSize: 3 })
    await run((l) => { l.selection.toggle(l.rows[1] ?? {}) })
    const seen: unknown[][] = []
    const before = sent.length
    await run((l) => { void l.bulk.start({ label: "Archive", run: (rows) => { seen.push(rows.map((r) => r["id"])) } }) })
    expect(seen).toEqual([["2"]])
    expect(now().selection.selectedRows).toEqual([])
    expect(sent.length).toBeGreaterThan(before)
  })

  it("says why an action failed and keeps the rows ticked", async () => {
    const { now, run } = await showList()
    await run((l) => { l.selection.toggle(l.rows[0] ?? {}) })
    await run((l) => { void l.bulk.start({ label: "Archive", run: () => { throw new Error("no") } }) })
    expect(now().bulk.error).toBe("no")
    expect(now().selection.selectedRows).toHaveLength(1)
  })
})
