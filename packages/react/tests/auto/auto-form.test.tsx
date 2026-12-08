// @vitest-environment jsdom
import React from "react"
import { describe, expect, it, vi } from "vitest"
import { AutoForm } from "../../src/auto/form/AutoForm.js"
import { AutoInput } from "../../src/auto/form/AutoInput.js"
import { AutoSubmit } from "../../src/auto/form/AutoSubmit.js"
import type { SaveFailure } from "../../src/auto/form/save-record.js"
import { elementOf, click, field, findButton, isolateEachTest, partOf, refusal, settle, testModels, type } from "./support.js"
import { markedParts } from "./marked-parts.js"
import { A_POST, PLACES, POSTS, refusedWith, showForm } from "./form-support.js"

isolateEachTest()

const inputOf = (root: ParentNode, name: string): HTMLInputElement | HTMLTextAreaElement => {
  const el = field(root, name)
  if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) return el
  throw new Error(`no text box for ${name}`)
}

const labelsOf = (root: ParentNode): string[] => Array.from(root.querySelectorAll("label"), (el) => el.textContent ?? "")

const fieldIds = (root: ParentNode): string[] => Array.from(root.querySelectorAll("[id^=field-]"), (el) => el.id).filter((id) => !id.endsWith("-error"))

describe("AutoForm: a new record", () => {
  it("draws the model's fields in order, leaving out the key the database fills and the link table", async () => {
    const { container } = await showForm(<AutoForm model="posts" />)
    expect(labelsOf(container)).toEqual(["Title *", "Body", "Views", "Author", "Created_at"])
    expect(container.textContent).toContain("New Post")
    expect(findButton(container, "Create")).toBeDefined()
  })

  it("creates the record from what was typed, and tells the app", async () => {
    const onSuccess = vi.fn()
    const { container, writes } = await showForm(<AutoForm model="posts" defaultValues={{ views: 7 }} onSuccess={onSuccess} />)
    await type(inputOf(container, "title"), "Hello")
    await click(elementOf(container, "button[type=submit]", HTMLButtonElement))
    expect(writes).toHaveLength(1)
    expect(writes[0]).toMatchObject({ method: "POST", body: { title: "Hello", views: 7 } })
    expect(onSuccess).toHaveBeenCalledTimes(1)
    expect(onSuccess.mock.calls[0]?.[0]).toMatchObject({ mode: "create", sent: true, changed: true, record: null, values: { title: "Hello", views: 7 } })
  })

  it("takes a title and button words of its own, or none", async () => {
    const first = await showForm(<AutoForm model="posts" title="Write something" submitLabel="Publish" />)
    expect(first.container.textContent).toContain("Write something")
    expect(findButton(first.container, "Publish")).toBeDefined()
    const second = await showForm(<AutoForm model="posts" title={null} />)
    expect(second.container.textContent).not.toContain("New Post")
  })

  it("names the record by the model's own label", async () => {
    const { container } = await showForm(<AutoForm model="posts" />, { models: testModels({ ...POSTS, label: "Article", labelPlural: "Articles" }) })
    expect(container.textContent).toContain("New Article")
  })
})

describe("AutoForm: a record that exists", () => {
  it("shows the record and sends only what changed", async () => {
    const onSuccess = vi.fn()
    const rows: Record<string, unknown>[] = [{ ...A_POST }]
    const { container, writes } = await showForm(<AutoForm model="posts" id="p1" onSuccess={onSuccess} />, { rows, onWrite: (w) => { Object.assign(rows[0] ?? {}, w.body); return null } })
    expect(inputOf(container, "title").value).toBe("Hello")
    expect(container.textContent).toContain("Edit Post")
    await type(inputOf(container, "title"), "Changed")
    await click(elementOf(container, "button[type=submit]", HTMLButtonElement))
    expect(writes).toHaveLength(1)
    expect(writes[0]).toMatchObject({ method: "PATCH", body: { title: "Changed" } })
    expect(writes[0]?.query).toContain("id=eq.p1")
    expect(onSuccess.mock.calls[0]?.[0]).toMatchObject({ mode: "edit", sent: true })
    expect(inputOf(container, "title").value).toBe("Changed")
  })

  it("says it saved with changed false, and sends nothing, when nothing changed", async () => {
    const onSuccess = vi.fn()
    const { container, writes } = await showForm(<AutoForm model="posts" id="p1" onSuccess={onSuccess} />, { rows: [A_POST] })
    await click(elementOf(container, "button[type=submit]", HTMLButtonElement))
    expect(writes).toEqual([])
    expect(onSuccess).toHaveBeenCalledTimes(1)
    expect(onSuccess.mock.calls[0]?.[0]).toMatchObject({ mode: "edit", changed: false, sent: false })
  })

  it("finds a record by findBy", async () => {
    const { container, sent } = await showForm(<AutoForm model="posts" findBy={{ title: "Hello" }} />, { rows: [A_POST] })
    expect(sent.find((r) => r.method === "GET")?.url.search).toContain("title=eq.Hello")
    expect(inputOf(container, "body").value).toBe("Some body text")
  })

  it("says so when there is no such record, and draws no fields", async () => {
    const { container } = await showForm(<AutoForm model="posts" id="nope" />, { rows: [] })
    expect(container.querySelector("[role=alert]")?.textContent).toBe("No Post was found.")
    expect(fieldIds(container)).toEqual([])
    expect(findButton(container, "Save")).toBeUndefined()
  })

  it("says in the server's words why a person with narrow access cannot read it", async () => {
    const { container } = await showForm(<AutoForm model="posts" id="p1" />, { rules: [() => refusal(403, "permission denied")] })
    expect(container.querySelector("[role=alert]")?.textContent).toBe("permission denied")
    expect(fieldIds(container)).toEqual([])
  })
})

describe("AutoForm: which fields", () => {
  it("draws only the fields `include` names, in its order", async () => {
    const { container } = await showForm(<AutoForm model="posts" include={["views", "title"]} />)
    expect(fieldIds(container)).toEqual(["field-views", "field-title"])
  })

  it("leaves out the fields `exclude` names", async () => {
    const { container } = await showForm(<AutoForm model="posts" exclude={["body", "author", "created_at"]} />)
    expect(fieldIds(container)).toEqual(["field-title", "field-views"])
  })

  it("still sends a default value for a field it does not draw", async () => {
    const { container, writes } = await showForm(<AutoForm model="posts" include={["title"]} defaultValues={{ views: 2 }} />)
    await type(inputOf(container, "title"), "Hi")
    await click(elementOf(container, "button[type=submit]", HTMLButtonElement))
    expect(writes[0]?.body).toEqual({ title: "Hi", views: 2 })
  })

  it("throws, naming the field, for one the model does not have", async () => {
    const quiet = vi.spyOn(console, "error").mockImplementation(() => undefined)
    await expect(showForm(<AutoForm model="posts" include={["nope"]} />)).rejects.toThrow('has no field "nope"')
    quiet.mockRestore()
  })

  it("draws a field read only when the model says it is, and locked inputs send nothing", async () => {
    const { container, writes } = await showForm(<AutoForm model="posts" id="p1" />, { rows: [A_POST] })
    expect(inputOf(container, "created_at").disabled || inputOf(container, "created_at").readOnly).toBe(true)
    await type(inputOf(container, "title"), "Changed")
    await click(elementOf(container, "button[type=submit]", HTMLButtonElement))
    expect(writes[0]?.body).toEqual({ title: "Changed" })
  })
})

describe("AutoForm: the key", () => {
  const places = testModels(PLACES)

  it("is typed on create when the model says a person types it", async () => {
    const { container, writes } = await showForm(<AutoForm model="places" />, { models: places })
    expect(inputOf(container, "code").disabled || inputOf(container, "code").readOnly).toBe(false)
    await type(inputOf(container, "code"), "LON")
    await click(elementOf(container, "button[type=submit]", HTMLButtonElement))
    expect(writes[0]?.body).toEqual({ code: "LON" })
  })

  it("is locked on an existing record", async () => {
    const { container } = await showForm(<AutoForm model="places" id="LON" />, { models: places, rows: [{ code: "LON", name: "London" }] })
    expect(inputOf(container, "code").disabled || inputOf(container, "code").readOnly).toBe(true)
  })

  it("is not asked for when the database fills it", async () => {
    const { container } = await showForm(<AutoForm model="posts" />)
    expect(field(container, "id")).toBeNull()
  })
})

describe("AutoForm: a save that did not happen", () => {
  it("shows a failed check beside its field and on the form, and sends nothing", async () => {
    const onFailure = vi.fn()
    const { container, writes } = await showForm(<AutoForm model="posts" onFailure={onFailure} />)
    await type(inputOf(container, "title"), "a title that is far too long")
    await click(elementOf(container, "button[type=submit]", HTMLButtonElement))
    expect(writes).toEqual([])
    expect(container.querySelector("#field-title-error")?.textContent).toBe("must be 10 characters or fewer (currently 28)")
    expect(container.querySelector("[role=alert]")?.textContent).toContain("Title must be 10 characters or fewer")
    expect(onFailure).toHaveBeenCalledWith(expect.objectContaining({ error: null }))
  })

  it("shows the server's message on the form and, when it names a field, beside it", async () => {
    const onFailure = vi.fn<(failure: SaveFailure) => void>()
    const { container } = await showForm(<AutoForm model="posts" onFailure={onFailure} />, {
      onWrite: () => refusedWith(400, { message: "That title is not allowed", code: "VALIDATION", field: "title" }),
    })
    await type(inputOf(container, "title"), "Hi")
    await click(elementOf(container, "button[type=submit]", HTMLButtonElement))
    expect(container.querySelector("#field-title-error")?.textContent).toBe("That title is not allowed")
    expect(container.textContent).toContain("That title is not allowed")
    expect(onFailure.mock.calls[0]?.[0].error?.message).toBe("That title is not allowed")
    expect(inputOf(container, "title").getAttribute("aria-invalid")).toBe("true")
  })

  it("shows a refusal that names no field on the form alone", async () => {
    const { container } = await showForm(<AutoForm model="posts" />, { onWrite: () => refusedWith(500, { message: "the disk is full", code: "53100" }) })
    await type(inputOf(container, "title"), "Hi")
    await click(elementOf(container, "button[type=submit]", HTMLButtonElement))
    expect(container.querySelector("[role=alert]")?.textContent).toBe("the disk is full")
    expect(container.querySelectorAll("[id$=-error]")).toHaveLength(0)
  })

  it("keeps what was typed after a refusal, so the person can try again", async () => {
    let refuse = true
    const { container, writes } = await showForm(<AutoForm model="posts" />, { onWrite: () => (refuse ? refusedWith(500, { message: "down", code: "53100" }) : null) })
    await type(inputOf(container, "title"), "Hi")
    await click(elementOf(container, "button[type=submit]", HTMLButtonElement))
    expect(inputOf(container, "title").value).toBe("Hi")
    refuse = false
    await click(elementOf(container, "button[type=submit]", HTMLButtonElement))
    expect(container.querySelector("[role=alert]")).toBeNull()
    expect(writes.at(-1)?.body).toEqual({ title: "Hi" })
  })

  it("does not break when the app's callback throws", async () => {
    const quiet = vi.spyOn(console, "error").mockImplementation(() => undefined)
    const { container } = await showForm(<AutoForm model="posts" onSuccess={() => { throw new Error("app bug") }} />)
    await type(inputOf(container, "title"), "Hi")
    await click(elementOf(container, "button[type=submit]", HTMLButtonElement))
    expect(quiet).toHaveBeenCalled()
    expect(findButton(container, "Create")?.disabled).toBe(false)
    quiet.mockRestore()
  })
})

describe("AutoForm: a layout of your own", () => {
  it("draws only the inputs and the button the app puts in it", async () => {
    const { container, writes } = await showForm(
      <AutoForm model="posts" title={null}>
        <p id="intro">Say hello</p>
        <AutoInput name="title" />
        <AutoSubmit>Send it</AutoSubmit>
      </AutoForm>,
    )
    expect(fieldIds(container)).toEqual(["field-title"])
    expect(container.querySelector("#intro")).not.toBeNull()
    await type(inputOf(container, "title"), "Hi")
    await click(findButton(container, "Send it") ?? container)
    expect(writes[0]?.body).toEqual({ title: "Hi" })
  })

  it("says what is wrong when an input is drawn outside a form, or names no field", async () => {
    const quiet = vi.spyOn(console, "error").mockImplementation(() => undefined)
    await expect(showForm(<AutoInput name="title" />)).rejects.toThrow("inside an <AutoForm>")
    await expect(showForm(<AutoForm model="posts"><AutoInput name="nope" /></AutoForm>)).rejects.toThrow('has no field "nope"')
    quiet.mockRestore()
  })
})

describe("AutoForm: what is redrawn when one field is typed in", () => {
  it("redraws the input typed in and no other", async () => {
    const renders = new Map<string, number>()
    const Counting = React.forwardRef<HTMLInputElement, React.ComponentPropsWithoutRef<typeof markedParts.Input>>((props, ref) => {
      renders.set(props.id ?? "", (renders.get(props.id ?? "") ?? 0) + 1)
      return <markedParts.Input {...props} ref={ref} />
    })
    const { container } = await showForm(<AutoForm model="posts" />, { parts: { Input: Counting } })
    const views = renders.get("field-views")
    const title = renders.get("field-title")
    expect(views).toBeGreaterThan(0)
    await type(inputOf(container, "title"), "Hello")
    expect(renders.get("field-title")).toBeGreaterThan(title ?? 0)
    expect(renders.get("field-views")).toBe(views)
  })
})

describe("AutoForm: the parts it draws with", () => {
  it("draws the title, message and button through the parts", async () => {
    const { container } = await showForm(<AutoForm model="posts" />)
    expect(partOf(container.querySelector("button[type=submit]"))).toBe("Button")
    expect(container.querySelector("[data-part=Text]")?.textContent).toBe("New Post")
  })

  it("waits while a save is under way", async () => {
    let release: (r: Response) => void = () => undefined
    const pending = new Promise<Response>((resolve) => { release = resolve })
    const { container } = await showForm(<AutoForm model="posts" />, { rules: [({ method }) => (method === "POST" ? pending : null)] })
    await type(inputOf(container, "title"), "Hi")
    await click(elementOf(container, "button[type=submit]", HTMLButtonElement))
    expect(findButton(container, "Create")?.disabled).toBe(true)
    release(new Response(null, { status: 204 }))
    await settle()
    expect(findButton(container, "Create")?.disabled).toBe(false)
  })
})
