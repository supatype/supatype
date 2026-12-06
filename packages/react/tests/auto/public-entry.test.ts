import { describe, expect, it } from "vitest"
import * as entry from "../../src/auto/index.js"
import * as main from "../../src/index.js"

/**
 * The public entry, `@supatype/react/auto`: exactly the names the docs promise, and none of the
 * helpers behind them. The main entry shares none of its names.
 */

const INPUTS = [
  "BlocksInput", "BooleanInput", "ButtonInput", "CodeInput", "ColorInput", "CurrencyInput", "DateInput",
  "DerivedTextInput", "DurationInput", "FileFieldInput", "GeoPointInput", "HasManyInput", "ImageInput",
  "JsonInput", "NumberInput", "PublishInput", "RelationInput", "RichTextInput", "SelectInput", "SlugInput",
  "TextInput", "XmlInput",
]

const VALUES = [
  "AutoButton", "AutoForm", "AutoInput", "AutoPartsProvider", "AutoSubmit", "AutoTable", "FieldInput",
  "useAutoParts", "useRecordForm", "useRecordList",
  ...INPUTS,
].sort()

describe("@supatype/react/auto", () => {
  it("has 22 inputs", () => {
    expect(INPUTS).toHaveLength(22)
  })

  it("exports exactly the documented names", () => {
    expect(Object.keys(entry).sort()).toEqual(VALUES)
  })

  it("exports only functions and components", () => {
    for (const [name, value] of Object.entries(entry)) {
      expect(["function", "object"], name).toContain(typeof value)
    }
  })

  it("shares no name with the main entry", () => {
    const shared = Object.keys(main).filter((name) => name in entry)
    expect(shared).toEqual([])
  })
})
