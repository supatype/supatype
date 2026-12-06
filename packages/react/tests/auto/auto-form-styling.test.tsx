// @vitest-environment jsdom
import React from "react"
import { describe, expect, it } from "vitest"
import { AutoForm } from "../../src/auto/form/AutoForm.js"
import { AutoInput } from "../../src/auto/form/AutoInput.js"
import { AutoSubmit } from "../../src/auto/form/AutoSubmit.js"
import type { AutoFormClassNames } from "../../src/auto/form/form-context.js"
import { act, click, elementOf, isolateEachTest, settle, type } from "./support.js"
import { probeParts } from "./probe-parts.js"
import { A_POST, refusedWith, showForm } from "./form-support.js"

isolateEachTest()

const SLOTS: Required<AutoFormClassNames> = {
  title: "slot-title",
  message: "slot-message",
  status: "slot-status",
  fields: "slot-fields",
  field: "slot-field",
  fieldParts: { label: "slot-label", error: "slot-error", inputRoot: "slot-input-root", input: { control: "slot-control" } },
  actions: "slot-actions",
  submit: "slot-submit",
}

const NATIVE_CONTROLS = "button, input, select, textarea, label, img, a"

describe("the class names of a form", () => {
  it("lands className on the form and each slot on the element it names", async () => {
    const { container } = await showForm(<AutoForm model="posts" className="root-class" classNames={SLOTS} />, {
      onWrite: () => refusedWith(400, { message: "No good", code: "VALIDATION", field: "title" }),
    })
    const title = elementOf(container, "#field-title", HTMLInputElement)
    await type(title, "Hi")
    await click(elementOf(container, "button[type=submit]", HTMLButtonElement))
    const has = (selector: string): boolean => container.querySelector(selector) !== null
    expect(container.querySelector("form")?.classList.contains("root-class")).toBe(true)
    for (const slot of ["title", "message", "fields", "field", "label", "error", "input-root", "control", "actions", "submit"]) {
      expect(has(`.slot-${slot}`), `slot ${slot}`).toBe(true)
    }
    expect(elementOf(container, ".slot-submit", HTMLButtonElement).type).toBe("submit")
    expect(elementOf(container, ".slot-message", HTMLElement).textContent).toBe("No good")
  })

  it("lands the status slot on the text shown when the record is not found", async () => {
    const { container } = await showForm(<AutoForm model="posts" id="nope" classNames={SLOTS} />, { rows: [] })
    expect(container.querySelector(".slot-status")?.textContent).toBe("No Post was found.")
  })

  it("joins the classes of one input and of the button of a custom layout to the form's, slot by slot", async () => {
    const { container } = await showForm(
      <AutoForm model="posts" classNames={SLOTS}>
        <AutoInput name="title" className="mine" classNames={{ label: "my-label", input: { hint: "my-hint" } }} />
        <AutoSubmit className="my-submit">Go</AutoSubmit>
      </AutoForm>,
    )
    expect(container.querySelector(".mine.slot-field")).not.toBeNull()
    expect(container.querySelector("label.my-label.slot-label")).not.toBeNull()
    expect(container.querySelector(".slot-control")).not.toBeNull()
    expect(container.querySelector(".slot-input-root")).not.toBeNull()
    expect(container.querySelector("button.my-submit.slot-submit")).not.toBeNull()
  })

  it("keeps the form's nested input slots when one input names another slot of the same group", async () => {
    const { container } = await showForm(
      <AutoForm model="posts" classNames={SLOTS}>
        <AutoInput name="title" classNames={{ input: { control: "own-control" } }} />
      </AutoForm>,
    )
    expect(container.querySelector(".slot-control.own-control")).not.toBeNull()
  })
})

describe("a form drawn with another set of parts", () => {
  it("holds no button, box, label or link of its own: only the form element", async () => {
    const { container } = await showForm(<AutoForm model="posts" id="p1" />, { rows: [A_POST], parts: probeParts })
    expect(Array.from(container.querySelectorAll(NATIVE_CONTROLS), (el) => el.tagName)).toEqual([])
    expect(container.querySelector("form")).not.toBeNull()
    expect(container.querySelector("[data-part]")).toBeNull()
    const drawn = new Set(Array.from(container.querySelectorAll("[data-swapped]"), (el) => el.getAttribute("data-swapped")))
    for (const part of ["Text", "Label", "Input", "Textarea", "Button"]) expect(drawn, part).toContain(part)
  })

  it("draws a failed save's message and a missing record through the swapped parts too", async () => {
    const failing = await showForm(<AutoForm model="posts" defaultValues={{ title: "Hi" }} />, { parts: probeParts, onWrite: () => refusedWith(500, { message: "down", code: "53100" }) })
    await act(() => { failing.container.querySelector("form")?.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })) })
    await settle()
    expect(failing.container.querySelector("[data-swapped=Text][role=alert]")?.textContent).toBe("down")
    expect(Array.from(failing.container.querySelectorAll(NATIVE_CONTROLS))).toEqual([])
    const missing = await showForm(<AutoForm model="posts" id="nope" />, { parts: probeParts, rows: [] })
    expect(missing.container.querySelector("[data-swapped=Text][role=alert]")?.textContent).toBe("No Post was found.")
    expect(Array.from(missing.container.querySelectorAll(NATIVE_CONTROLS))).toEqual([])
  })

  it("saves when the form is submitted, whatever the swapped button is", async () => {
    const { container, writes } = await showForm(<AutoForm model="posts" defaultValues={{ title: "Hi" }} />, { parts: probeParts })
    await act(() => { container.querySelector("form")?.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })) })
    await settle()
    expect(writes[0]).toMatchObject({ method: "POST", body: { title: "Hi" } })
  })
})
