// @vitest-environment jsdom
import { describe, expect, it } from "vitest"
import { act, button, isolateEachTest, settle } from "./support.js"
import { editFirstRowCell, renderBrowser } from "./data-browser-support.js"

/**
 * The data browser on a table whose primary key is `org` plus `seat`. It named a row by `org`, so
 * editing a cell or deleting a row changed every seat of the org.
 */

isolateEachTest()

function column(name: string, udt: string, primary: boolean): Record<string, unknown> {
  return {
    table_name: "message", table_schema: "public", column_name: name, udt_name: udt, is_nullable: "NO",
    column_default: null, is_primary: primary, is_foreign_key: false, references_col: null, is_unique: false, row_count: 3,
  }
}

const COLUMNS = [column("org", "text", true), column("seat", "int4", true), column("role", "text", false)]
const ROWS = [
  { org: "acme", seat: 1, role: "admin" },
  { org: "acme", seat: 2, role: "member" },
  { org: "beta", seat: 1, role: "member" },
]

describe("the data browser on a table with a composite primary key", () => {
  it("edits one row, naming every key column", async () => {
    const { container, writes } = await renderBrowser({ columns: COLUMNS, rows: ROWS })
    await editFirstRowCell(container, 2, "owner")
    const patch = writes.find((w) => w.method === "PATCH")
    expect(patch?.path).toContain("org=eq.acme")
    expect(patch?.path).toContain("seat=eq.1")
  })

  it("deletes one row, naming every key column", async () => {
    const { container, writes } = await renderBrowser({ columns: COLUMNS, rows: ROWS })
    await act(async () => button(container, "Del").click())
    await act(async () => button(container.ownerDocument.body, "Delete record").click())
    await settle()
    const del = writes.find((w) => w.method === "DELETE")
    expect(del?.path).toContain("org=eq.acme")
    expect(del?.path).toContain("seat=eq.1")
  })

  it("keeps rows that share an org apart when ticking them", async () => {
    const { container } = await renderBrowser({ columns: COLUMNS, rows: ROWS })
    const boxes = container.querySelectorAll<HTMLInputElement>("tbody input[type='checkbox']")
    await act(async () => boxes[0]?.click())
    expect(Array.from(boxes).map((b) => b.checked)).toEqual([true, false, false])
  })
})
