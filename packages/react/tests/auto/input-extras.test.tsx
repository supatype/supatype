// @vitest-environment jsdom
import React from "react"
import { describe, expect, it, vi } from "vitest"
import { AutoForm } from "../../src/auto/form/AutoForm.js"
import { AutoInput } from "../../src/auto/form/AutoInput.js"
import { AutoSubmit } from "../../src/auto/form/AutoSubmit.js"
import { FieldInput, InputForWidget } from "../../src/auto/inputs/FieldInput.js"
import { optionLabel } from "../../src/auto/lib/option-label.js"
import { act, click, elementOf, field, inputProps, isolateEachTest, partOf, settle, showInput, testField, testModel, testModels, type } from "./support.js"
import { showForm, refusedWith, type Write } from "./form-support.js"

/**
 * Per-input extras on AutoInput and FieldInput (label, help, prefix, suffix, widget, option
 * labels), and the select that starts blank.
 */

isolateEachTest()

const TASKS = testModel({
  name: "Task",
  tableName: "posts",
  fields: [
    testField({ name: "title", label: "Title", widget: "text" }),
    testField({ name: "hours", label: "Hours", widget: "number" }),
    testField({ name: "status", label: "Status", widget: "select", required: true, options: { values: ["in_progress", "done"] } }),
    testField({ name: "stage", label: "Stage", widget: "select", options: { values: ["first_draft", "final"] } }),
  ],
})
const MODELS = testModels(TASKS)

const selectOf = (root: ParentNode, name: string): HTMLSelectElement => elementOf(root, `#field-${name}`, HTMLSelectElement)
const optionTexts = (select: HTMLSelectElement): string[] => Array.from(select.options, (o) => o.textContent ?? "")
const labelsOf = (root: ParentNode): string[] => Array.from(root.querySelectorAll("label"), (el) => el.textContent ?? "")

/** A server whose `status` column has no default: a write that leaves it out is refused as not null. */
const refuseWithoutStatus = (write: Write): Response | null =>
  typeof write.body === "object" && write.body !== null && "status" in write.body
    ? null
    : refusedWith(400, { message: 'null value in column "status" of relation "posts" violates not-null constraint', code: "23502" })

async function pick(select: HTMLSelectElement, value: string): Promise<void> {
  const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value")?.set
  await act(() => { setter?.call(select, value); select.dispatchEvent(new Event("change", { bubbles: true })) })
  await settle()
}

describe("AutoInput extras", () => {
  it("replaces the label and draws a help line the input is described by", async () => {
    const { container } = await showForm(
      <AutoForm model="posts"><AutoInput name="title" label="Name of the task" help="Shown on the board" /></AutoForm>,
      { models: MODELS },
    )
    expect(labelsOf(container)).toEqual(["Name of the task"])
    const input = field(container, "title")
    const help = container.querySelector("#field-title-help")
    expect(help?.textContent).toBe("Shown on the board")
    expect(input?.getAttribute("aria-describedby")).toBe("field-title-help")
    expect(input?.getAttribute("aria-label")).toBe("Name of the task")
  })

  it("names the help and the refusal together when both are there", async () => {
    const p = inputProps(testField({ name: "title" }), "x", { error: "Too short" })
    const { container } = await showInput(<FieldInput {...p} display={{ help: "Shown on the board" }} />)
    expect(field(container, "title")?.getAttribute("aria-describedby")).toBe("field-title-help field-title-error")
  })

  it("names no help line when the input is drawn without the wrapper that draws it", async () => {
    const p = inputProps(testField({ name: "title" }), "x", { error: "Too short" })
    const { container } = await showInput(<InputForWidget {...p} />)
    expect(container.querySelector("#field-title-help")).toBeNull()
    expect(field(container, "title")?.getAttribute("aria-describedby")).toBe("field-title-error")
  })

  it("names the prefix and suffix text in the box's description", async () => {
    const { container } = await showForm(
      <AutoForm model="posts"><AutoInput name="hours" help="Whole hours" prefix="about" suffix="hours" /></AutoForm>,
      { models: MODELS },
    )
    const describedBy = field(container, "hours")?.getAttribute("aria-describedby") ?? ""
    expect(describedBy).toBe("field-hours-help field-hours-prefix field-hours-suffix")
    expect(container.querySelector("#field-hours-suffix")?.textContent).toBe("hours")
  })

  it("names the server's refusal and sets aria-invalid on a duration and a point too", async () => {
    const duration = inputProps(testField({ name: "length", widget: "duration" }), null, { error: "Too long" })
    const point = inputProps(testField({ name: "place", widget: "geopoint" }), null, { error: "Not allowed" })
    const { container } = await showInput(<><FieldInput {...duration} display={{ help: "Hours and minutes" }} /><FieldInput {...point} /></>)
    expect(field(container, "length")?.getAttribute("aria-describedby")).toBe("field-length-help field-length-error")
    expect(field(container, "length")?.getAttribute("aria-invalid")).toBe("true")
    expect(field(container, "place")?.getAttribute("aria-describedby")).toBe("field-place-error")
    expect(field(container, "place")?.getAttribute("aria-invalid")).toBe("true")
  })

  it("refuses a prefix or suffix for an input that has no text box to draw it beside", async () => {
    const quiet = vi.spyOn(console, "error").mockImplementation(() => undefined)
    const model = testModel({ name: "Task", tableName: "posts", fields: [testField({ name: "done", widget: "boolean" })] })
    await expect(showForm(<AutoForm model="posts"><AutoInput name="done" suffix="yes" /></AutoForm>, { models: testModels(model) }))
      .rejects.toThrow('field "done" is drawn as a boolean input, which cannot show a prefix or suffix')
    quiet.mockRestore()
  })

  it("draws a prefix and a suffix beside the box through the Input part", async () => {
    const { container } = await showForm(
      <AutoForm model="posts"><AutoInput name="hours" prefix="about" suffix="hours" /></AutoForm>,
      { models: MODELS },
    )
    const spans = Array.from(container.querySelectorAll("span")).map((s) => s.textContent)
    expect(spans).toContain("about")
    expect(spans).toContain("hours")
    expect(partOf(field(container, "hours"))).toBe("Input")
  })

  it("draws a text field with another input kind", async () => {
    const { container } = await showForm(<AutoForm model="posts"><AutoInput name="title" widget="textarea" /></AutoForm>, { models: MODELS })
    expect(partOf(field(container, "title"))).toBe("Textarea")
  })

  it("refuses an input kind that cannot hold the field's value, naming both", async () => {
    const quiet = vi.spyOn(console, "error").mockImplementation(() => undefined)
    await expect(showForm(<AutoForm model="posts"><AutoInput name="title" widget="number" /></AutoForm>, { models: MODELS }))
      .rejects.toThrow('field "title" cannot be drawn as "number"')
    await expect(showForm(<AutoForm model="posts"><AutoInput name="title" widget="select" /></AutoForm>, { models: MODELS }))
      .rejects.toThrow("lists no values")
    quiet.mockRestore()
  })

  it("reaches an app that draws FieldInput itself, through the same display", async () => {
    const config = testField({ name: "hours", label: "Hours", widget: "number" })
    const { container } = await showInput(<FieldInput {...inputProps(config, 2)} display={{ label: "Time spent", help: "Whole hours", suffix: "hours" }} />)
    expect(labelsOf(container)).toEqual(["Time spent"])
    expect(container.querySelector("#field-hours-help")?.textContent).toBe("Whole hours")
    expect(Array.from(container.querySelectorAll("span"), (s) => s.textContent)).toContain("hours")
  })

  it("draws no second visible label for the label it hands the part", async () => {
    const { container } = await showInput(<FieldInput {...inputProps(testField({ name: "title", label: "Title" }), "x")} />)
    expect(labelsOf(container)).toEqual(["Title"])
  })
})

describe("a select", () => {
  it("starts blank with a Select placeholder when it is required and has no value, and saves nothing it did not show", async () => {
    const p = inputProps(TASKS.fields[2] ?? testField({ name: "status" }), null)
    const { container } = await showInput(<InputForWidget {...p} />)
    const select = selectOf(container, "status")
    expect(select.value).toBe("")
    expect(optionTexts(select)).toEqual(["Select", "In progress", "Done"])
    expect(p.onChange).not.toHaveBeenCalled()
  })

  it("keeps an optional select as it was", async () => {
    const p = inputProps(TASKS.fields[3] ?? testField({ name: "stage" }), null)
    const { container } = await showInput(<InputForWidget {...p} />)
    expect(selectOf(container, "stage").value).toBe("")
    expect(optionTexts(selectOf(container, "stage"))).toEqual(["Select…", "First draft", "Final"])
    expect(p.onChange).not.toHaveBeenCalled()
  })

  it("leaves a required select untouched out of the saved record, so the form refuses it as an empty required field", async () => {
    const { container, writes } = await showForm(
      <AutoForm model="posts"><AutoInput name="title" /><AutoInput name="status" /><AutoSubmit /></AutoForm>,
      { models: MODELS, onWrite: refuseWithoutStatus },
    )
    await type(elementOf(container, "#field-title", HTMLInputElement), "Write docs")
    await click(elementOf(container, "button[type=submit]", HTMLButtonElement))
    expect(writes).toHaveLength(1)
    expect(writes[0]?.body).toEqual({ title: "Write docs" })
    expect(container.querySelector("#field-status-error")?.textContent).toContain("required")
  })

  it("saves the status once one is picked, and the same server then accepts it", async () => {
    const { container, writes } = await showForm(
      <AutoForm model="posts"><AutoInput name="title" /><AutoInput name="status" /><AutoSubmit /></AutoForm>,
      { models: MODELS, onWrite: refuseWithoutStatus },
    )
    await type(elementOf(container, "#field-title", HTMLInputElement), "Write docs")
    await pick(selectOf(container, "status"), "done")
    await click(elementOf(container, "button[type=submit]", HTMLButtonElement))
    expect(writes[0]?.body).toEqual({ title: "Write docs", status: "done" })
    expect(container.querySelector("#field-status-error")).toBeNull()
  })

  it("saves the value, not the words, when one is picked", async () => {
    const p = inputProps(TASKS.fields[2] ?? testField({ name: "status" }), null)
    const { container } = await showInput(<InputForWidget {...p} />)
    await pick(selectOf(container, "status"), "in_progress")
    expect(p.onChange).toHaveBeenLastCalledWith("in_progress")
  })

  it("shows the app's words for each value, and the humanised value for the rest", async () => {
    const config = testField({ name: "role", widget: "select", options: { values: ["admin", "member", "read_only"] } })
    const { container } = await showInput(<FieldInput {...inputProps(config, "member", { display: { optionLabels: { admin: "A role", member: "A member" } } })} />)
    const select = selectOf(container, "role")
    expect(optionTexts(select)).toEqual(["Select…", "A role", "A member", "Read only"])
    expect(Array.from(select.options, (o) => o.value)).toEqual(["", "admin", "member", "read_only"])
    expect(select.value).toBe("member")
  })

  it.each([["status", true], ["stage", false]])("shows a saved value that is not among the options of %s (required: %s), so the box shows what is saved", async (name) => {
    const p = inputProps(TASKS.fields.find((f) => f.name === name) ?? testField({ name }), "old_value")
    const { container } = await showInput(<InputForWidget {...p} />)
    const select = selectOf(container, name)
    expect(select.value).toBe("old_value")
    expect(optionTexts(select)).toContain("Old value")
    expect(p.onChange).not.toHaveBeenCalled()
  })

  it("takes optionLabels from AutoInput", async () => {
    const { container } = await showForm(
      <AutoForm model="posts"><AutoInput name="stage" optionLabels={{ first_draft: "Rough" }} /></AutoForm>,
      { models: MODELS },
    )
    expect(optionTexts(selectOf(container, "stage"))).toEqual(["Select…", "Rough", "Final"])
  })
})

describe("optionLabel", () => {
  it.each([
    ["iOS", "iOS"],
    ["FAQs", "FAQs"],
    ["USD", "USD"],
    ["in_progress", "In progress"],
    ["in-progress", "In progress"],
    ["tier_2", "Tier 2"],
    ["win95", "Win95"],
  ])("shows %s as %s", (value, words) => {
    expect(optionLabel(value)).toBe(words)
  })

  it("lets the app's words win, and ignores an inherited key", () => {
    expect(optionLabel("in_progress")).toBe("In progress")
    expect(optionLabel("in_progress", { in_progress: "Doing" })).toBe("Doing")
    expect(optionLabel("constructor", {})).toBe("Constructor")
    expect(optionLabel("done", { done: "" })).toBe("Done")
  })
})
