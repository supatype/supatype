// @vitest-environment jsdom
import React, { act } from "react"
import { createRoot, type Root } from "react-dom/client"
import { afterEach, beforeAll, describe, expect, it } from "vitest"
import type { ModelDetails, ModelDetailsDocument, ModelFieldDetails } from "@supatype/common/model-details"
import { SupatypeProvider } from "../../src/context.js"
import { AutoForm } from "../../src/auto/form/AutoForm.js"
import { AutoTable } from "../../src/auto/table/AutoTable.js"
import { clientFor, liveStack, type LiveStack, type Person } from "./stack.js"

/**
 * The ready-made table and form against a running stack, as the masking suite sets it up: the
 * `employee` table, whose `salary` only an admin reads (a rule that withholds for everyone else), whose
 * `ssn` only its owner reads (a rule that reads the row), and whose `name` and `grade` carry no rule.
 * The stack answers; nothing here fakes a reply. `tests/e2e/masking/specs/08-react-withheld.spec.ts`
 * runs this, then looks in the database to see what the form's save left alone.
 */

const ANY_WITHHELD = "[aria-label^='Hidden by a field access rule']"
const HIDDEN = "Hidden by a field access rule"
const HIDDEN_OR_EMPTY = "Hidden by a field access rule, or empty"

const field = (name: string, widget: ModelFieldDetails["widget"], over: Partial<ModelFieldDetails> = {}): ModelFieldDetails => ({
  name, label: name, widget, required: false, readOnly: false, localized: false, showInList: true, filterable: false, sortable: false, ...over,
})

const model = (tableName: string, fields: ModelFieldDetails[]): ModelDetails => ({
  name: tableName, tableName, label: tableName, labelPlural: `${tableName}s`, primaryKey: ["id"], listColumns: fields.map((f) => f.name),
  searchFields: [], defaultSort: null, singleton: false, primaryKeyTyped: false, fields: [field("id", "uuid", { showInList: false }), ...fields],
})

const MODELS: ModelDetailsDocument = {
  version: 1,
  models: [
    model("employee", [field("name", "text", { sortable: true }), field("grade", "number"), field("salary", "number"), field("ssn", "text")]),
    model("note", [field("body", "text")]),
  ],
}

let stack: LiveStack
beforeAll(() => { stack = liveStack() })

const roots: Root[] = []
afterEach(async () => {
  for (const root of roots.splice(0)) await act(async () => { root.unmount() })
  document.body.replaceChildren()
})

/** `ui` drawn as `who`, over the real stack. */
async function draw(who: Person, ui: React.ReactElement): Promise<HTMLElement> {
  Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true)
  const container = document.body.appendChild(document.createElement("div"))
  const root = createRoot(container)
  roots.push(root)
  await act(async () => { root.render(<SupatypeProvider client={clientFor(stack, who)} models={MODELS}>{ui}</SupatypeProvider>) })
  return container
}

/** Waits, in real time, until `ready` holds for the container. */
async function until(container: HTMLElement, what: string, ready: (c: HTMLElement) => boolean): Promise<void> {
  for (let waited = 0; waited < 20_000; waited += 100) {
    if (ready(container)) return
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 100)) })
  }
  throw new Error(`gave up waiting for ${what}. The page held: ${container.textContent}`)
}

const rowsDrawn = (c: HTMLElement): boolean => c.querySelectorAll("tbody tr").length >= 3
const columnOf = (c: HTMLElement, index: number): string[] => Array.from(c.querySelectorAll("tbody tr"), (tr) => tr.children[index]?.textContent ?? "")
const labelsIn = (c: HTMLElement): (string | null)[] => Array.from(c.querySelectorAll(ANY_WITHHELD), (el) => el.getAttribute("aria-label"))

/** The employees table as `who`, named columns, in name order: a, b, then the admin (`name-z`). */
async function employees(who: Person, columns: string[]): Promise<HTMLElement> {
  const table = <AutoTable model="employee" columns={columns} searchable={false} initialSort={{ field: "name", direction: "asc" }} />
  const container = await draw(who, table)
  await until(container, "the employee rows", rowsDrawn)
  return container
}

describe("a rule that withholds for everyone: salary, which only an admin reads", () => {
  it("shows a padlock in every cell for a person who is not an admin", async () => {
    const c = await employees("a", ["name", "salary"])
    expect(columnOf(c, 0)).toEqual(["name-a", "name-b", "name-z"])
    expect(labelsIn(c)).toEqual([HIDDEN, HIDDEN, HIDDEN])
  })

  it("shows the values to the admin, whose read the rule allows, with no padlock", async () => {
    const c = await employees("admin", ["name", "salary"])
    expect(columnOf(c, 1)).toEqual(["120000", "95000", "300000"])
    expect(labelsIn(c)).toEqual([])
  })
})

describe("a rule that reads the row: ssn, which only its owner reads", () => {
  it("shows the owner's own value and hidden-or-empty for the others", async () => {
    const c = await employees("a", ["name", "ssn"])
    expect(columnOf(c, 1)).toEqual(["SSN-A-111", "\u{1F512}?", "\u{1F512}?"])
    expect(labelsIn(c)).toEqual([HIDDEN_OR_EMPTY, HIDDEN_OR_EMPTY])
  })

  it("draws the owner's value as an input in the owner's form, and a padlock in someone else's", async () => {
    const own = await draw("a", <AutoForm model="employee" id={stack.ids.a} />)
    await until(own, "the owner's form", (el) => el.querySelector("#field-ssn") !== null)
    const input = own.querySelector("input#field-ssn")
    expect(input instanceof HTMLInputElement ? input.value : null).toBe("SSN-A-111")
    const other = await draw("a", <AutoForm model="employee" id={stack.ids.b} />)
    await until(other, "the other form", (el) => el.querySelector("#field-ssn") !== null)
    expect(other.querySelector("#field-ssn")?.getAttribute("aria-label")).toBe(HIDDEN_OR_EMPTY)
  })
})

describe("a rule that withholds nothing", () => {
  it("draws unrestricted columns of a table that has restricted ones as they are", async () => {
    const c = await employees("a", ["name", "grade"])
    expect(columnOf(c, 1)).toEqual(["9", "12", "20"])
    expect(labelsIn(c)).toEqual([])
  })

  it("draws a table with no restricted column, which the server names none for, as it is", async () => {
    const { error } = await clientFor(stack, "a").from("note").insert({ id: stack.ids.a, body: "a note" })
    expect(error).toBeNull()
    const c = await draw("a", <AutoTable model="note" columns={["body"]} searchable={false} />)
    await until(c, "the note", (el) => el.querySelectorAll("tbody tr").length === 1)
    expect(columnOf(c, 0)).toEqual(["a note"])
    expect(labelsIn(c)).toEqual([])
  })

  it("draws every input in a form of an unrestricted record, locked by nothing", async () => {
    const c = await draw("a", <AutoForm model="note" id={stack.ids.a} />)
    await until(c, "the note form", (el) => el.querySelector("#field-body") !== null)
    expect(c.querySelector("input#field-body")).not.toBeNull()
    expect(labelsIn(c)).toEqual([])
  })
})

// Last, because it renames person a, which changes the order the tables above are read in.
describe("a save of a record with a withheld value", () => {
  it("draws a padlock in place of the input, and sends the name alone", async () => {
    const saved: Record<string, unknown>[] = []
    const form = <AutoForm model="employee" id={stack.ids.a} onSuccess={(s) => { saved.push(s.values) }} />
    const c = await draw("a", form)
    await until(c, "the form", (el) => el.querySelector("#field-name") !== null)
    expect(c.querySelector("#field-salary")?.getAttribute("aria-label")).toBe(HIDDEN)
    expect(c.querySelector("input#field-salary")).toBeNull()
    const name = c.querySelector("#field-name")
    if (!(name instanceof HTMLInputElement)) throw new Error("no name input")
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(name, stack.renamed)
      name.dispatchEvent(new Event("input", { bubbles: true }))
    })
    const submit = c.querySelector("button[type=submit]")
    if (!(submit instanceof HTMLButtonElement)) throw new Error("no submit button")
    await act(async () => { submit.click() })
    await until(c, "the save", () => saved.length > 0)
    expect(saved).toEqual([{ name: stack.renamed }])
  })
})
