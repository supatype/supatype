// @vitest-environment jsdom
import React from "react"
import { describe, expect, it, vi } from "vitest"
import { AutoTable, type AutoTableProps } from "../../src/auto/table/AutoTable.js"
import {
  alertText, bodyColumn, elapse, bodyRows, filterSelects, headers, navigation, pick, pressNamed, rowBoxes, rowsServer, searchBox,
  show, sortMarks, statusText, type Row,
} from "./table-support.js"
import { USER_TOKEN, act, button, click, isolateEachTest, key, refusal, settle, testField, testModel, testModels, type, type Answer, type Sent } from "./support.js"
import { createMockWebSocketClass, deliverInsert, subscribedChannels } from "../../../client/tests/helpers/mock-websocket.js"

/** The ready-made table: what it draws from the model details, and what the person can do with it. */

isolateEachTest()

const POSTS: Row[] = [
  { id: "1", title: "Alpha", status: "draft", views: 5 },
  { id: "2", title: "Bravo", status: "live", views: 9 },
  { id: "3", title: "Charlie", status: "draft", views: 1 },
  { id: "4", title: "Delta", status: "live", views: 7 },
  { id: "5", title: "Echo", status: "draft", views: 3 },
]

export const MODELS = testModels(
  testModel({
    listColumns: ["title", "status", "views"],
    searchFields: ["title"],
    defaultSort: { field: "title", direction: "asc" },
    fields: [
      testField({ name: "title", label: "Headline", showInList: true, sortable: true }),
      testField({ name: "status", label: "State", widget: "select", showInList: true, filterable: true, options: { values: ["draft", "live"] } }),
      testField({ name: "views", label: "Views", widget: "number", showInList: true, sortable: true }),
      testField({ name: "secret", label: "Secret" }),
    ],
  }),
)

async function showTable(props: Partial<AutoTableProps> = {}, rules: Answer[] = [rowsServer("posts", POSTS)]) {
  return show(<AutoTable model="posts" {...props} />, { models: MODELS, rules })
}

const reads = (sent: Sent[]): Sent[] => sent.filter((r) => r.method === "GET" && r.url.pathname.endsWith("/posts"))

describe("the columns", () => {
  it("are the model's list columns, headed by the field labels, in order", async () => {
    const { container } = await showTable({ pageSize: 2 })
    expect(headers(container)).toEqual(["Headline", "State", "Views"])
    expect(bodyColumn(container, 0)).toEqual(["Alpha", "Bravo"])
    expect(bodyColumn(container, 2)).toEqual(["5", "9"])
  })

  it("can be named, renamed, or computed, and left out", async () => {
    const { container } = await showTable({
      columns: ["views", { header: "Name", field: "title" }, { header: "Shout", render: (row) => String(row["title"]).toUpperCase() }],
      pageSize: 2,
    })
    expect(headers(container)).toEqual(["Views", "Name", "Shout"])
    expect(bodyColumn(container, 2)).toEqual(["ALPHA", "BRAVO"])
    const left = await showTable({ excludeColumns: ["status"] })
    expect(headers(left.container).slice(-2)).toEqual(["Headline", "Views"])
  })

  it("name the fix when a column names a field the model does not have", async () => {
    await expect(showTable({ columns: ["nope"] })).rejects.toThrow(/not a field of Post/)
  })
})

describe("paging", () => {
  it("shows where the reader is and moves a page at a time", async () => {
    const { container, sent } = await showTable({ pageSize: 2 })
    expect(navigation(container)?.textContent).toContain("1 to 2 of 5")
    expect(button(container, "Previous").disabled).toBe(true)
    await pressNamed(container, "Next")
    expect(bodyColumn(container, 0)).toEqual(["Charlie", "Delta"])
    expect(reads(sent).at(-1)?.url.searchParams.get("offset")).toBe("2")
    await pressNamed(container, "Next")
    expect(bodyColumn(container, 0)).toEqual(["Echo"])
    expect(button(container, "Next").disabled).toBe(true)
    await pressNamed(container, "Previous")
    expect(bodyColumn(container, 0)).toEqual(["Charlie", "Delta"])
  })
})

describe("sorting", () => {
  it("sorts on a sortable header, flips, then goes back, and marks the order on the header", async () => {
    const { container } = await showTable()
    expect(sortMarks(container)).toEqual(["ascending", undefined, undefined])
    await pressNamed(container, "Views")
    expect(bodyColumn(container, 2)).toEqual(["1", "3", "5", "7", "9"])
    expect(sortMarks(container)).toEqual([undefined, undefined, "ascending"])
    await pressNamed(container, "Views ↑")
    expect(bodyColumn(container, 2)).toEqual(["9", "7", "5", "3", "1"])
    expect(sortMarks(container)).toEqual([undefined, undefined, "descending"])
    await pressNamed(container, "Views ↓")
    expect(sortMarks(container)).toEqual(["ascending", undefined, undefined])
  })

  it("gives a header that cannot be sorted no button", async () => {
    const { container } = await showTable()
    expect(container.querySelectorAll("th")[1]?.querySelectorAll("button")).toHaveLength(0)
  })

  it("starts in the order it is told to", async () => {
    const { container } = await showTable({ initialSort: { field: "views", direction: "desc" } })
    expect(bodyColumn(container, 2)).toEqual(["9", "7", "5", "3", "1"])
  })
})

describe("searching and filtering", () => {
  it("narrows the rows to those matching the search, and offers no box when asked not to", async () => {
    const { container } = await showTable()
    await type(searchBox(container), "alp")
    await elapse(300)
    expect(bodyColumn(container, 0)).toEqual(["Alpha"])
    const none = await showTable({ searchable: false })
    expect(none.container.querySelector("input[type=search]")).toBeNull()
  })

  it("filters on a field with a fixed set of values", async () => {
    const { container } = await showTable()
    await pick(filterSelects(container)[0]!, "live")
    expect(bodyColumn(container, 0)).toEqual(["Bravo", "Delta"])
    await pick(filterSelects(container)[0]!, "")
    expect(bodyColumn(container, 0)).toHaveLength(5)
  })

  it("keeps the filter it was given underneath", async () => {
    const { container } = await showTable({ filter: { status: "draft" } })
    expect(bodyColumn(container, 0)).toEqual(["Alpha", "Charlie", "Echo"])
  })
})

describe("selecting and bulk actions", () => {
  it("runs an action on the ticked rows, then unticks them and reads again", async () => {
    const seen: Row[][] = []
    const { container, sent } = await showTable({ actions: [{ label: "Archive", run: (rows) => { seen.push(rows) } }] })
    expect(container.textContent).not.toContain("Archive")
    await click(rowBoxes(container)[1]!)
    await click(rowBoxes(container)[3]!)
    expect(container.textContent).toContain("2 selected")
    const before = reads(sent).length
    await pressNamed(container, "Archive")
    expect(seen).toHaveLength(1)
    expect(seen[0]?.map((r) => r["id"])).toEqual(["2", "4"])
    expect(reads(sent).length).toBeGreaterThan(before)
    expect(container.textContent).not.toContain("selected")
  })

  it("ticks the whole page from the header box", async () => {
    const { container } = await showTable({ selectable: true, pageSize: 3 })
    await click(container.querySelector<HTMLInputElement>("input[aria-label='Select all']")!)
    expect(rowBoxes(container).map((box) => box.checked)).toEqual([true, true, true])
  })

  it("says why an action failed, and keeps the rows ticked", async () => {
    const run = vi.fn(async () => { throw new Error("permission denied for table posts") })
    const { container } = await showTable({ actions: [{ label: "Archive", run }] })
    await click(rowBoxes(container)[0]!)
    await pressNamed(container, "Archive")
    expect(alertText(container)).toBe("permission denied for table posts")
    expect(container.textContent).toContain("1 selected")
  })
})

describe("clicking a row", () => {
  it("hands the row to onClick, for a click and for Enter", async () => {
    const onClick = vi.fn()
    const { container } = await showTable({ onClick, pageSize: 2 })
    await click(bodyRows(container)[1]!)
    expect(onClick).toHaveBeenLastCalledWith(expect.objectContaining({ id: "2" }))
    await key(bodyRows(container)[0]!, "Enter")
    expect(onClick).toHaveBeenLastCalledWith(expect.objectContaining({ id: "1" }))
    expect(onClick).toHaveBeenCalledTimes(2)
  })

  it("does not open the row when its box is ticked", async () => {
    const onClick = vi.fn()
    const { container } = await showTable({ onClick, selectable: true })
    await click(rowBoxes(container)[0]!)
    expect(rowBoxes(container)[0]?.checked).toBe(true)
    expect(onClick).not.toHaveBeenCalled()
  })

  it("makes a row a tab stop only when it can be opened", async () => {
    const { container } = await showTable()
    expect(bodyRows(container)[0]?.hasAttribute("tabindex")).toBe(false)
  })
})

describe("an empty table", () => {
  it("says there is nothing, in the model's words, or in the app's", async () => {
    const { container } = await showTable({}, [rowsServer("posts", [])])
    expect(statusText(container)).toBe("No Posts found")
    const own = await showTable({ emptyState: "Write your first post" }, [rowsServer("posts", [])])
    expect(own.container.textContent).toContain("Write your first post")
  })
})

describe("the person's access", () => {
  it("lists only the rows their rules let through, as them", async () => {
    const { container, sent } = await showTable({}, [rowsServer("posts", POSTS.filter((p) => p["status"] === "live"))])
    expect(bodyColumn(container, 0)).toEqual(["Bravo", "Delta"])
    expect(reads(sent).every((r) => r.authorization === `Bearer ${USER_TOKEN}`)).toBe(true)
  })

  it("says why when the rules refuse the read, in the server's words, and lists nothing", async () => {
    const { container } = await showTable({}, [() => refusal(403, "permission denied for table posts")])
    expect(alertText(container)).toContain("permission denied for table posts")
    expect(bodyColumn(container, 0)).toEqual([])
  })
})

describe("live", () => {
  it("reads again when the server says a row changed, and not otherwise", async () => {
    const { MockWebSocket, instances } = createMockWebSocketClass()
    vi.stubGlobal("WebSocket", MockWebSocket)
    const quiet = await showTable({})
    expect(instances).toHaveLength(0)
    await act(() => { quiet.root.unmount() })
    const { sent } = await showTable({ live: true })
    for (let i = 0; i < 20 && instances.length === 0; i++) await settle(1)
    const socket = instances[0]
    if (socket === undefined) throw new Error("the table never opened a socket")
    const channel = subscribedChannels(socket)[0]
    if (channel === undefined) throw new Error("the table joined no channel")
    const before = reads(sent).length
    await act(() => { deliverInsert(socket, channel, 9) })
    await elapse(250)
    expect(reads(sent).length).toBe(before + 1)
  })
})
