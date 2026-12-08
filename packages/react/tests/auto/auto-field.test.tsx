// @vitest-environment jsdom
import React from "react"
import { describe, expect, it } from "vitest"
import { AutoForm } from "../../src/auto/form/AutoForm.js"
import { AutoInput } from "../../src/auto/form/AutoInput.js"
import { AutoSubmit } from "../../src/auto/form/AutoSubmit.js"
import { useAutoField, type AutoField } from "../../src/auto/form/use-auto-field.js"
import { elementOf, click, isolateEachTest, mountSignedIn } from "./support.js"
import { A_POST, POST_MODELS, showForm } from "./form-support.js"

isolateEachTest()

/** What a control of the app's own saw of its field, recorded on every draw. */
type Seen = { [name: string]: AutoField }

/** A control of the app's own: a button that sets the field, and its error and state in the open. */
function Custom({ name, seen }: { name: string; seen: Seen }): React.ReactElement {
  const field = useAutoField(name)
  seen[name] = field
  return (
    <div data-testid={name}>
      <button type="button" data-set={name} onClick={() => { field.setValue("Short") }}>set</button>
      <span data-error={name}>{field.error ?? ""}</span>
    </div>
  )
}

const errorOf = (root: ParentNode, name: string): string => elementOf(root, `[data-error=${name}]`, HTMLElement).textContent ?? ""

describe("useAutoField", () => {
  it("gives a field's value, details and state to a control of the app's own", async () => {
    const seen: Seen = {}
    await showForm(<AutoForm model="posts" id="p1"><Custom name="title" seen={seen} /><Custom name="created_at" seen={seen} /><Custom name="id" seen={seen} /></AutoForm>, { rows: [A_POST] })
    expect(seen["title"]).toMatchObject({ value: "Hello", error: undefined, readOnly: false })
    expect(seen["title"]?.config).toMatchObject({ name: "title", label: "Title", widget: "text", required: true })
    expect(seen["created_at"]?.readOnly).toBe(true)
    expect(seen["id"]?.readOnly).toBe(true)
  })

  it("sets the form's value, which is what a save sends", async () => {
    const seen: Seen = {}
    const { container, writes } = await showForm(<AutoForm model="posts" id="p1"><Custom name="title" seen={seen} /><AutoSubmit /></AutoForm>, { rows: [A_POST] })
    await click(elementOf(container, "[data-set=title]", HTMLButtonElement))
    expect(seen["title"]?.value).toBe("Short")
    await click(elementOf(container, "button[type=submit]", HTMLButtonElement))
    expect(writes[0]).toMatchObject({ method: "PATCH", body: { title: "Short" } })
  })

  it("gives the same setValue on every draw", async () => {
    const seen: Seen = {}
    const { container } = await showForm(<AutoForm model="posts" id="p1"><Custom name="title" seen={seen} /></AutoForm>, { rows: [A_POST] })
    const first = seen["title"]?.setValue
    await click(elementOf(container, "[data-set=title]", HTMLButtonElement))
    expect(seen["title"]?.setValue).toBe(first)
  })

  it("shows the error the form has for the field, then takes it away when the field is set", async () => {
    const seen: Seen = {}
    const { container } = await showForm(<AutoForm model="posts" validate={() => ({ title: "Not that one" })}><Custom name="title" seen={seen} /><AutoSubmit /></AutoForm>)
    await click(elementOf(container, "[data-set=title]", HTMLButtonElement))
    await click(elementOf(container, "button[type=submit]", HTMLButtonElement))
    expect(errorOf(container, "title")).toBe("Not that one")
    expect(seen["title"]?.error).toBe("Not that one")
    await click(elementOf(container, "[data-set=title]", HTMLButtonElement))
    expect(errorOf(container, "title")).toBe("")
  })

  it("says where it has to be drawn, outside an AutoForm", async () => {
    await expect(mountSignedIn(<Custom name="title" seen={{}} />, POST_MODELS)).rejects.toThrow("useAutoField has to be drawn inside an <AutoForm>.")
  })

  it("says which field the model lacks", async () => {
    await expect(showForm(<AutoForm model="posts"><Custom name="nope" seen={{}} /></AutoForm>)).rejects.toThrow('The model "posts" has no field "nope".')
  })

  it("reads the same field the built-in input draws, so an AutoInput beside it shows what the control set", async () => {
    const seen: Seen = {}
    const { container } = await showForm(<AutoForm model="posts" id="p1"><AutoInput name="title" /><Custom name="title" seen={seen} /></AutoForm>, { rows: [A_POST] })
    await click(elementOf(container, "[data-set=title]", HTMLButtonElement))
    expect(elementOf(container, "#field-title", HTMLInputElement).value).toBe("Short")
  })
})
