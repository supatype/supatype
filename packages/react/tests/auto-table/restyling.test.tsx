import React from "react"
import { afterEach, describe, expect, it } from "vitest"
import type { ReactTestInstance } from "react-test-renderer"
import { AutoTable } from "../../src/auto/table/AutoTable.js"
import type { TableClassNames } from "../../src/auto/table/classnames.js"
import type { TableParts } from "../../src/auto/table/parts.js"
import { cleanUp, hosts, refusal, rowsServer, show, tick, testField, testModel, testModels, type Answer, type Row } from "./support.js"

/** The two ways to restyle a table: class names, and another set of basic parts. */

afterEach(cleanUp)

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
  toolbar: "slot-toolbar", search: "slot-search", filter: "slot-filter", table: "slot-table", header: "slot-header",
  row: "slot-row", cell: "slot-cell", empty: "slot-empty", pager: "slot-pager", error: "slot-error", action: "slot-action",
}

const classOf = (el: ReactTestInstance): string => String(el.props["className"] ?? "")
const withClass = (nodes: ReactTestInstance[], name: string): ReactTestInstance[] => nodes.filter((n) => classOf(n).split(" ").includes(name))

describe("the class names of a table", () => {
  const table = (extra: Partial<React.ComponentProps<typeof AutoTable>> = {}): React.ReactElement => (
    <AutoTable
      model="posts" pageSize={2} className="root-class" classNames={SLOTS}
      actions={[{ label: "Archive", run: () => undefined }]} {...extra}
    />
  )

  it("puts className on the outermost element and each slot on the element it names", async () => {
    const { tree } = await show(table(), { models: MODELS, rules: [rowsServer("posts", POSTS)] })
    await tick(hosts(tree, "input").filter((i) => i.props["type"] === "checkbox")[1] as ReactTestInstance, true)
    const all = tree.root.findAll(() => true)
    expect(classOf(tree.root.children[0] as ReactTestInstance).split(" ")).toContain("root-class")
    const expected: Record<string, string> = {
      "slot-search": "input", "slot-filter": "select", "slot-table": "table", "slot-header": "th", "slot-row": "tr",
      "slot-cell": "td", "slot-pager": "nav", "slot-action": "button",
    }
    for (const [name, tag] of Object.entries(expected)) {
      expect(withClass(hosts(tree, tag), name).length, `${name} on a ${tag}`).toBeGreaterThan(0)
    }
    expect(withClass(all, "slot-toolbar").length).toBeGreaterThan(0)
  })

  it("puts the empty slot on the message in place of rows", async () => {
    const { tree } = await show(table(), { models: MODELS, rules: [rowsServer("posts", [])] })
    expect(withClass(hosts(tree, "div"), "slot-empty")).toHaveLength(1)
  })

  it("puts the error slot on the message that says why the read failed", async () => {
    const refuse: Answer = () => refusal()
    const { tree } = await show(table(), { models: MODELS, rules: [refuse] })
    expect(withClass(hosts(tree, "div"), "slot-error")).toHaveLength(1)
  })

  it("lets a class passed win over the part's own", async () => {
    const { tree } = await show(<AutoTable model="posts" className="p-0" />, { models: MODELS, rules: [rowsServer("posts", POSTS)] })
    const root = classOf(tree.root.children[0] as ReactTestInstance).split(" ")
    expect(root).toContain("p-0")
    expect(root).not.toContain("p-4")
  })
})

/** A part drawn as a `div` marked with its name, so nothing a table draws is a native table, button or form control. */
function stand(name: string): React.ComponentType<{ children?: React.ReactNode }> {
  return function Stand({ children }) {
    return <div data-part={name}>{children}</div>
  }
}

function StandPager(): React.ReactElement {
  return <div data-part="Pager" />
}

const SWAPPED: Partial<TableParts> = {
  Table: stand("Table"), THead: stand("THead"), TBody: stand("TBody"), Tr: stand("Tr"), Th: stand("Th"), Td: stand("Td"),
  Button: stand("Button"), Checkbox: stand("Checkbox"), Input: stand("Input"), Select: stand("Select"), Pager: StandPager,
}

const NATIVE = ["table", "thead", "tbody", "tr", "th", "td", "button", "input", "select"]

describe("a swapped set of basic parts", () => {
  const drawn = (): React.ReactElement => <AutoTable model="posts" pageSize={2} actions={[{ label: "Archive", run: () => undefined }]} />

  it("draws with the default parts, which are native elements, when nothing is swapped", async () => {
    const { tree } = await show(drawn(), { models: MODELS, rules: [rowsServer("posts", POSTS)] })
    for (const tag of NATIVE) expect(hosts(tree, tag).length, tag).toBeGreaterThan(0)
  })

  it("draws no native table, row, cell, button, input or select once they are swapped", async () => {
    const { tree } = await show(drawn(), { models: MODELS, parts: SWAPPED, rules: [rowsServer("posts", POSTS)] })
    for (const tag of NATIVE) expect(hosts(tree, tag), tag).toHaveLength(0)
    for (const part of ["Table", "THead", "TBody", "Tr", "Th", "Td", "Pager", "Input", "Select", "Checkbox"]) {
      expect(hosts(tree, "div").filter((d) => d.props["data-part"] === part).length, part).toBeGreaterThan(0)
    }
  })

  it("keeps the default for a part left out of the swap", async () => {
    const { tree } = await show(drawn(), { models: MODELS, parts: { Table: stand("Table") }, rules: [rowsServer("posts", POSTS)] })
    expect(hosts(tree, "table")).toHaveLength(0)
    expect(hosts(tree, "td").length).toBeGreaterThan(0)
  })
})
