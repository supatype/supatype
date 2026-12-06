import React from "react"
import { describe, expect, it, vi } from "vitest"
import { act } from "react-test-renderer"
import { AutoTable, type AutoTableProps } from "../../src/auto/table/AutoTable.js"
import {
  advance, bodyColumn, buttonNamed, flush, hosts, isolateEachTable, navigation, press, rowsServer, show, textOf, tick, typeInto, type Row,
} from "./table-support.js"
import { USER_TOKEN, refusal, testField, testModel, testModels, type Answer, type Sent } from "./support.js"
import { createMockWebSocketClass, deliverInsert, subscribedChannels } from "../../../client/tests/helpers/mock-websocket.js"

/** The ready-made table: what it draws from the model details, and what the person can do with it. */

isolateEachTable()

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
const headers = (tree: Awaited<ReturnType<typeof showTable>>["tree"]): string[] => hosts(tree, "th").map((th) => textOf(th).replace(/\s*[↑↓]$/, ""))

describe("the columns", () => {
  it("are the model's list columns, headed by the field labels, in order", async () => {
    const { tree } = await showTable({ pageSize: 2 })
    expect(headers(tree)).toEqual(["Headline", "State", "Views"])
    expect(bodyColumn(tree, 0)).toEqual(["Alpha", "Bravo"])
    expect(bodyColumn(tree, 2)).toEqual(["5", "9"])
  })

  it("can be named, renamed, or computed, and left out", async () => {
    const { tree } = await showTable({
      columns: ["views", { header: "Name", field: "title" }, { header: "Shout", render: (row) => String(row["title"]).toUpperCase() }],
      pageSize: 2,
    })
    expect(headers(tree)).toEqual(["Views", "Name", "Shout"])
    expect(bodyColumn(tree, 2)).toEqual(["ALPHA", "BRAVO"])
    const left = await showTable({ excludeColumns: ["status"] })
    expect(headers(left.tree).slice(-2)).toEqual(["Headline", "Views"])
  })

  it("name the fix when a column names a field the model does not have", async () => {
    await expect(showTable({ columns: ["nope"] })).rejects.toThrow(/not a field of Post/)
  })
})

describe("paging", () => {
  it("shows where the reader is and moves a page at a time", async () => {
    const { tree, sent } = await showTable({ pageSize: 2 })
    expect(textOf(navigation(tree)!)).toContain("1 to 2 of 5")
    expect(buttonNamed(tree, "Previous").props["disabled"]).toBe(true)
    await press(buttonNamed(tree, "Next"))
    expect(bodyColumn(tree, 0)).toEqual(["Charlie", "Delta"])
    expect(reads(sent).at(-1)?.url.searchParams.get("offset")).toBe("2")
    await press(buttonNamed(tree, "Next"))
    expect(bodyColumn(tree, 0)).toEqual(["Echo"])
    expect(buttonNamed(tree, "Next").props["disabled"]).toBe(true)
    await press(buttonNamed(tree, "Previous"))
    expect(bodyColumn(tree, 0)).toEqual(["Charlie", "Delta"])
  })
})

describe("sorting", () => {
  it("sorts on a sortable header, flips, then goes back, and marks the order on the header", async () => {
    const { tree } = await showTable()
    const sortOf = (): (string | undefined)[] => hosts(tree, "th").map((th) => (th.props["aria-sort"] === undefined ? undefined : String(th.props["aria-sort"])))
    expect(sortOf()).toEqual(["ascending", undefined, undefined])
    await press(buttonNamed(tree, "Views"))
    expect(bodyColumn(tree, 2)).toEqual(["1", "3", "5", "7", "9"])
    expect(sortOf()).toEqual([undefined, undefined, "ascending"])
    await press(buttonNamed(tree, "Views ↑"))
    expect(bodyColumn(tree, 2)).toEqual(["9", "7", "5", "3", "1"])
    await press(buttonNamed(tree, "Views ↓"))
    expect(sortOf()).toEqual(["ascending", undefined, undefined])
  })

  it("gives a header that cannot be sorted no button", async () => {
    const { tree } = await showTable()
    expect(hosts(hosts(tree, "th")[1]!, "button")).toHaveLength(0)
  })

  it("starts in the order it is told to", async () => {
    const { tree } = await showTable({ initialSort: { field: "views", direction: "desc" } })
    expect(bodyColumn(tree, 2)).toEqual(["9", "7", "5", "3", "1"])
  })
})

describe("searching and filtering", () => {
  it("narrows the rows to those matching the search, and offers no box when asked not to", async () => {
    const { tree } = await showTable()
    await typeInto(hosts(tree, "input")[0]!, "alp")
    await advance(300)
    expect(bodyColumn(tree, 0)).toEqual(["Alpha"])
    const none = await showTable({ searchable: false })
    expect(hosts(none.tree, "input")).toHaveLength(0)
  })

  it("filters on a field with a fixed set of values", async () => {
    const { tree } = await showTable()
    await typeInto(hosts(tree, "select")[0]!, "live")
    expect(bodyColumn(tree, 0)).toEqual(["Bravo", "Delta"])
    await typeInto(hosts(tree, "select")[0]!, "")
    expect(bodyColumn(tree, 0)).toHaveLength(5)
  })

  it("keeps the filter it was given underneath", async () => {
    const { tree } = await showTable({ filter: { status: "draft" } })
    expect(bodyColumn(tree, 0)).toEqual(["Alpha", "Charlie", "Echo"])
  })
})

describe("selecting and bulk actions", () => {
  it("runs an action on the ticked rows, then unticks them and reads again", async () => {
    const seen: Row[][] = []
    const { tree, sent } = await showTable({ actions: [{ label: "Archive", run: (rows) => { seen.push(rows) } }] })
    const boxes = (): ReturnType<typeof hosts> => hosts(tree, "input").filter((i) => i.props["type"] === "checkbox")
    expect(hosts(tree, "button").some((b) => textOf(b) === "Archive")).toBe(false)
    await tick(boxes()[2]!, true)
    await tick(boxes()[4]!, true)
    expect(textOf(tree.root)).toContain("2 selected")
    const before = reads(sent).length
    await press(buttonNamed(tree, "Archive"))
    expect(seen).toHaveLength(1)
    expect(seen[0]?.map((r) => r["id"])).toEqual(["2", "4"])
    expect(reads(sent).length).toBeGreaterThan(before)
    expect(textOf(tree.root)).not.toContain("selected")
  })

  it("ticks the whole page from the header box", async () => {
    const { tree } = await showTable({ selectable: true, pageSize: 3 })
    await tick(hosts(tree, "input").find((i) => i.props["aria-label"] === "Select all")!, true)
    expect(hosts(tree, "input").filter((i) => i.props["checked"] === true)).toHaveLength(4)
  })

  it("says why an action failed, and keeps the rows ticked", async () => {
    const run = vi.fn(async () => { throw new Error("permission denied for table posts") })
    const { tree } = await showTable({ actions: [{ label: "Archive", run }] })
    await tick(hosts(tree, "input").filter((i) => i.props["type"] === "checkbox")[1]!, true)
    await press(buttonNamed(tree, "Archive"))
    expect(textOf(hosts(tree, "div").find((d) => d.props["role"] === "alert")!)).toBe("permission denied for table posts")
    expect(textOf(tree.root)).toContain("1 selected")
  })
})

describe("clicking a row", () => {
  it("hands the row to onClick", async () => {
    const onClick = vi.fn()
    const { tree } = await showTable({ onClick, pageSize: 2 })
    await press(hosts(tree, "tbody")[0]!.findAllByType("tr")[1]!)
    expect(onClick).toHaveBeenCalledWith(expect.objectContaining({ id: "2" }))
  })
})

describe("an empty table", () => {
  it("says there is nothing, in the model's words, or in the app's", async () => {
    const { tree } = await showTable({}, [rowsServer("posts", [])])
    expect(textOf(hosts(tree, "div").find((d) => d.props["role"] === "status")!)).toBe("No Post found")
    const own = await showTable({ emptyState: "Write your first post" }, [rowsServer("posts", [])])
    expect(textOf(own.tree.root)).toContain("Write your first post")
  })
})

describe("the person's access", () => {
  it("lists only the rows their rules let through, as them", async () => {
    const { tree, sent } = await showTable({}, [rowsServer("posts", POSTS.filter((p) => p["status"] === "live"))])
    expect(bodyColumn(tree, 0)).toEqual(["Bravo", "Delta"])
    expect(reads(sent).every((r) => r.authorization === `Bearer ${USER_TOKEN}`)).toBe(true)
  })

  it("says why when the rules refuse the read, in the server's words, and lists nothing", async () => {
    const { tree } = await showTable({}, [() => refusal(403, "permission denied for table posts")])
    expect(textOf(hosts(tree, "div").find((d) => d.props["role"] === "alert")!)).toContain("permission denied for table posts")
    expect(bodyColumn(tree, 0)).toEqual([])
  })
})

describe("live", () => {
  it("reads again when the server says a row changed, and not otherwise", async () => {
    const { MockWebSocket, instances } = createMockWebSocketClass()
    vi.stubGlobal("WebSocket", MockWebSocket)
    const quiet = await showTable({})
    expect(instances).toHaveLength(0)
    await act(async () => { quiet.tree.unmount() })
    const { sent } = await showTable({ live: true })
    for (let i = 0; i < 20 && instances.length === 0; i++) await flush(1)
    const socket = instances[0]
    if (socket === undefined) throw new Error("the table never opened a socket")
    const channel = subscribedChannels(socket)[0]
    if (channel === undefined) throw new Error("the table joined no channel")
    const before = reads(sent).length
    await act(async () => { deliverInsert(socket, channel, 9) })
    await flush()
    expect(reads(sent).length).toBe(before + 1)
  })
})
