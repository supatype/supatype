import { describe, expect, it } from "vitest"
import { splitGalleyFields } from "../src/lib/galley-fields.js"
import { recordTitleColumn } from "../src/lib/record-title.js"
import { testField, testModel } from "./support.js"

const id = testField({ name: "id", widget: "uuid" })
const title = testField({ name: "title", label: "Title", localized: true })
const body = testField({ name: "body", widget: "blocks" })

describe("the field Galley draws as the title", () => {
  it("skips the primary key at the head of the list columns", () => {
    const model = testModel({ fields: [id, title, body], listColumns: ["id", "title", "slug"], primaryKey: "id" })
    expect(recordTitleColumn(model)).toBe("title")
    const split = splitGalleyFields(recordTitleColumn(model), model.fields)
    expect(split.title?.name).toBe("title")
    expect(split.record.map((f) => f.name)).toEqual(["id"])
  })

  it("keeps the first list column when it is not the key", () => {
    const model = testModel({ fields: [id, title], listColumns: ["title"], primaryKey: "id" })
    expect(recordTitleColumn(model)).toBe("title")
  })
})
