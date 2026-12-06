// @vitest-environment jsdom
import React from "react"
import { describe, expect, it } from "vitest"
import { AutoTable } from "../../src/auto/table/AutoTable.js"
import { useRecordList } from "../../src/auto/table/use-record-list.js"
import { probeParts } from "./probe-parts.js"
import { isolateEachTest, maskedBy, partOf, testField, testModel, testModels, type Answer } from "./support.js"
import { all, bodyColumn, rowsServer, show, type Row } from "./table-support.js"

/** A value the server withheld is drawn as a padlock in the table, and an empty one still reads as empty. */

isolateEachTest()

const PEOPLE: Row[] = [
  { id: "1", name: "Ada", salary: null, ssn: "111" },
  { id: "2", name: "Bo", salary: null, ssn: null },
  { id: "3", name: "Cy", salary: 90, ssn: null },
]

const MODELS = testModels(
  testModel({
    name: "Person",
    tableName: "people",
    label: "Person",
    labelPlural: "People",
    listColumns: ["name", "salary", "ssn"],
    fields: [
      testField({ name: "name", showInList: true }),
      testField({ name: "salary", widget: "number", showInList: true }),
      testField({ name: "ssn", showInList: true }),
    ],
  }),
)

const padlocks = (scope: ParentNode): HTMLElement[] => all(scope, "td [aria-label^='Hidden by a field access rule']")

async function showPeople(header: string | null, extra: Partial<React.ComponentProps<typeof AutoTable>> = {}, parts?: Parameters<typeof show>[1]) {
  const server: Answer = rowsServer("people", PEOPLE)
  return show(<AutoTable model="people" searchable={false} {...extra} />, { models: MODELS, rules: [header === null ? server : maskedBy(header, server)], ...parts })
}

describe("a table cell for a withheld value", () => {
  it("draws the padlock where a rule withholds the column, whoever the row is", async () => {
    const { container } = await showPeople("salary=identity")
    expect(bodyColumn(container, 1)).toEqual(["\u{1F512}", "\u{1F512}", "90"])
    expect(padlocks(container).map((el) => el.getAttribute("aria-label"))).toEqual(Array(2).fill("Hidden by a field access rule"))
  })

  it("says hidden or empty where the rule reads the row, and keeps the values that came back", async () => {
    const { container } = await showPeople("ssn=row")
    expect(bodyColumn(container, 2)).toEqual(["111", "\u{1F512}?", "\u{1F512}?"])
    expect(padlocks(container).map((el) => el.getAttribute("aria-label"))).toEqual(Array(2).fill("Hidden by a field access rule, or empty"))
  })

  it("changes nothing when the server names no column", async () => {
    const { container } = await showPeople(null)
    expect(bodyColumn(container, 1)).toEqual(["-", "-", "90"])
    expect(padlocks(container)).toEqual([])
  })

  it("changes nothing in a column the server did not name", async () => {
    const { container } = await showPeople("ssn=row")
    expect(bodyColumn(container, 1)).toEqual(["-", "-", "90"])
  })

  it("draws the padlock through the swapped part, and gives it the withheld class", async () => {
    const swapped = await showPeople("salary=identity", { classNames: { withheld: "slot-withheld" } })
    expect(padlocks(swapped.container).every((el) => el.classList.contains("slot-withheld"))).toBe(true)
    const probed = await showPeople("salary=identity", {}, { parts: { ...probeParts } })
    expect(all(probed.container, "[data-swapped=WithheldValue]")).toHaveLength(2)
    const marked = await showPeople("salary=identity")
    expect(all(marked.container, "td [data-part=WithheldValue]")).toHaveLength(2)
    expect(partOf(marked.container.querySelector("td [data-part=WithheldValue]"))).toBe("WithheldValue")
  })

  it("leaves a column the app draws itself to the app", async () => {
    const { container } = await showPeople("salary=identity", { columns: [{ header: "Pay", render: (row) => `pay:${String(row["salary"])}`, fields: ["salary"] }] })
    expect(bodyColumn(container, 0)).toEqual(["pay:null", "pay:null", "pay:90"])
  })
})

describe("a linked record whose key column is withheld", () => {
  const LINKED = testModels(
    testModel({
      name: "Person",
      tableName: "people",
      listColumns: ["name", "boss"],
      fields: [
        testField({ name: "name", showInList: true }),
        testField({ name: "boss", widget: "relation", showInList: true, options: { target: "people", cardinality: "belongsTo", foreignKey: "boss_id" } }),
      ],
    }),
  )

  it("draws the padlock in the cell, as the form does, when the key column is the one named", async () => {
    const rows: Row[] = [{ id: "1", name: "Ada", boss_id: null }]
    const { container } = await show(<AutoTable model="people" searchable={false} />, { models: LINKED, rules: [maskedBy("boss_id=identity", rowsServer("people", rows))] })
    expect(padlocks(container)).toHaveLength(1)
  })
})

describe("the list a custom table reads", () => {
  it("hands back the columns the server named", async () => {
    const seen: { names: readonly string[] } = { names: [] }
    function Probe(): null {
      seen.names = useRecordList("people").maskedFields.map((m) => `${m.column}=${m.scope}`)
      return null
    }
    await show(<Probe />, { models: MODELS, rules: [maskedBy("salary=identity, ssn=row", rowsServer("people", PEOPLE))] })
    expect(seen.names).toEqual(["salary=identity", "ssn=row"])
  })
})
