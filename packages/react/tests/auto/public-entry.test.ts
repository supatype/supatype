import { describe, expect, it } from "vitest"
import * as entry from "../../src/auto/index.js"
import * as main from "../../src/index.js"
import * as editorsEntry from "../../src/auto/editors.js"
import type { AutoEditors, AutoField, FieldDisplay, FieldMessages, ListControlActions, RecordForm, RecordList, SubmitEvent, ValidateRecord, WithheldAccess } from "../../src/auto/index.js"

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
  "AutoButton", "AutoForm", "AutoInput", "AutoPartsProvider", "AutoSubmit", "AutoTable", "AutoVersionFields", "FieldInput",
  "useAutoField", "useAutoParts", "useRecordForm", "useRecordList",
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

  it("leaves the editors to their own entry, which exports one value, and their type to this one", () => {
    expect(Object.keys(entry)).not.toContain("editors")
    expect(Object.keys(editorsEntry)).toEqual(["editors"])
    expect(Object.keys(editorsEntry.editors).sort()).toEqual(["code", "richText"])
  })

  it("shares no name with the main entry", () => {
    const shared = Object.keys(main).filter((name) => name in entry)
    expect(shared).toEqual([])
  })
})

/**
 * Types a caller reaches through a hook's result but could not otherwise name: the list's controls
 * and what a form's submit is handed. Naming them here fails the typecheck if the entry stops
 * exporting them.
 */
describe("the types a hook's result is made of", () => {
  it("can be named from the entry", () => {
    const controls = (list: RecordList): ListControlActions => list
    const event: SubmitEvent = { preventDefault: () => undefined }
    const howSure = (form: RecordForm, field: string): WithheldAccess | undefined => form.withheld[field]
    const switchedOn = (editors: AutoEditors): AutoEditors => editors
    const shownAs = (display: FieldDisplay): FieldDisplay => display
    expect(typeof shownAs).toBe("function")
    const messages: FieldMessages = { title: "Too short" }
    const check: ValidateRecord = () => messages
    const readOnlyOf = (field: AutoField): boolean => field.readOnly
    expect(check({})).toBe(messages)
    expect(typeof readOnlyOf).toBe("function")
    expect(typeof switchedOn).toBe("function")
    expect(typeof controls).toBe("function")
    expect(typeof howSure).toBe("function")
    expect(event.preventDefault()).toBeUndefined()
  })
})
