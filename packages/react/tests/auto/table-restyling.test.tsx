// @vitest-environment jsdom
import React from "react"
import { describe, expect, it } from "vitest"
import { AutoTable } from "../../src/auto/table/AutoTable.js"
import type { TableClassNames } from "../../src/auto/table/classnames.js"
import { probeParts } from "./probe-parts.js"
import { click, isolateEachTest, refusal, testField, testModel, testModels, type Answer } from "./support.js"
import { all, navigation, rowBoxes, rowsServer, show, type Row } from "./table-support.js"

/** The two ways to restyle a table: class names, and another set of basic parts. */

isolateEachTest()

const POSTS: Row[] = [
  { id: "1", title: "Alpha", status: "draft" },
  { id: "2", title: "Bravo", status: "live" },
  { id: "3", title: "Charlie", status: "live" },
]

const MODELS = testModels(
  testModel({
    listColumns: ["title", "status"],
    searchFields: ["title"],
    fields: [
      testField({ name: "title", showInList: true, sortable: true }),
      testField({ name: "status", widget: "select", showInList: true, filterable: true, options: { values: ["draft", "live"] } }),
    ],
  }),
)

const SLOTS: Required<TableClassNames> = {
  toolbar: "slot-toolbar", search: "slot-search", filter: "slot-filter", bulk: "slot-bulk", action: "slot-action", table: "slot-table",
  head: "slot-head", header: "slot-header", headerButton: "slot-header-button", body: "slot-body", row: "slot-row", cell: "slot-cell",
  checkbox: "slot-checkbox", withheld: "slot-withheld", empty: "slot-empty", pager: "slot-pager", error: "slot-error",
}

const withClass = (scope: ParentNode, selector: string, name: string): HTMLElement[] =>
  all(scope, selector).filter((el) => el.classList.contains(name))

describe("the class names of a table", () => {
  const table = (extra: Partial<React.ComponentProps<typeof AutoTable>> = {}): React.ReactElement => (
    <AutoTable
      model="posts" pageSize={2} className="root-class" classNames={SLOTS}
      actions={[{ label: "Archive", run: () => undefined }]} {...extra}
    />
  )

  it("puts className on the outermost element and each slot on the element it names", async () => {
    const { container } = await show(table(), { models: MODELS, rules: [rowsServer("posts", POSTS)] })
    await click(rowBoxes(container)[0]!)
    expect(container.firstElementChild?.classList.contains("root-class")).toBe(true)
    const expected: Record<string, string> = {
      "slot-search": "input", "slot-filter": "select", "slot-table": "table", "slot-head": "thead", "slot-header": "th",
      "slot-header-button": "button", "slot-body": "tbody", "slot-row": "tr", "slot-cell": "td", "slot-action": "button",
      "slot-checkbox": "input", "slot-bulk": "span",
    }
    for (const [name, tag] of Object.entries(expected)) {
      expect(withClass(container, tag, name).length, `${name} on a ${tag}`).toBeGreaterThan(0)
    }
    // The empty, error and withheld slots have no element while ordinary rows are showing; their own tests draw them.
    for (const name of Object.values(SLOTS).filter((n) => n !== SLOTS.empty && n !== SLOTS.error && n !== SLOTS.withheld)) expect(container.querySelector(`.${name}`), `.${name} is drawn`).not.toBeNull()
    expect(navigation(container)?.classList.contains("slot-pager")).toBe(true)
  })

  it("lets a class the caller gives beat the default it conflicts with", async () => {
    const classNames = { search: "w-96", pager: "justify-end" }
    const { container } = await show(table({ className: "gap-8", classNames }), { models: MODELS, rules: [rowsServer("posts", POSTS)] })
    const root = container.firstElementChild
    expect([root?.classList.contains("gap-8"), root?.classList.contains("gap-3")]).toEqual([true, false])
    const search = container.querySelector("input[type=search]")
    expect([search?.classList.contains("w-96"), search?.classList.contains("w-64")]).toEqual([true, false])
    const pager = navigation(container)
    expect([pager?.classList.contains("justify-end"), pager?.classList.contains("justify-between")]).toEqual([true, false])
  })

  it("puts the empty slot on the message in place of rows", async () => {
    const { container } = await show(table(), { models: MODELS, rules: [rowsServer("posts", [])] })
    expect(withClass(container, "div", "slot-empty")).toHaveLength(1)
  })

  it("puts the error slot on the message that says why the read failed", async () => {
    const refuse: Answer = () => refusal()
    const { container } = await show(table(), { models: MODELS, rules: [refuse] })
    expect(withClass(container, "div", "slot-error")).toHaveLength(1)
  })
})

const NATIVE = ["table", "thead", "tbody", "tr", "th", "td", "button", "input", "select"]
const swapped = (scope: ParentNode, part: string): HTMLElement[] => all(scope, "div").filter((d) => d.getAttribute("data-swapped") === part)

describe("a swapped set of basic parts", () => {
  const drawn = (): React.ReactElement => <AutoTable model="posts" pageSize={2} actions={[{ label: "Archive", run: () => undefined }]} />

  it("draws with the default parts, which are native elements, when nothing is swapped", async () => {
    const { container } = await show(drawn(), { models: MODELS, rules: [rowsServer("posts", POSTS)] })
    for (const tag of NATIVE) expect(all(container, tag).length, tag).toBeGreaterThan(0)
  })

  it("draws no native table, row, cell, button, input or select once they are swapped", async () => {
    const { container } = await show(drawn(), { models: MODELS, parts: probeParts, rules: [rowsServer("posts", POSTS)] })
    for (const tag of NATIVE) expect(all(container, tag), tag).toHaveLength(0)
    for (const part of ["Table", "THead", "TBody", "Tr", "Th", "Td", "Input", "Select", "Checkbox", "Button"]) {
      expect(swapped(container, part).length, part).toBeGreaterThan(0)
    }
  })

  it("keeps the default for a part left out of the swap", async () => {
    const { container } = await show(drawn(), { models: MODELS, parts: { Table: probeParts.Table }, rules: [rowsServer("posts", POSTS)] })
    expect(all(container, "table")).toHaveLength(0)
    expect(all(container, "td").length).toBeGreaterThan(0)
  })
})
