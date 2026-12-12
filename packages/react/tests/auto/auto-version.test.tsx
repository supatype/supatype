// @vitest-environment jsdom
import { describe, expect, it } from "vitest"
import { AutoForm } from "../../src/auto/form/AutoForm.js"
import { click, elementOf, isolateEachTest, testField, testModel, testModels, type, type Answer } from "./support.js"
import { A_POST, AUTHORS, POST_FIELDS, showForm } from "./form-support.js"

isolateEachTest()

// A form of a versioned model reads the version the record is at, so a save is refused when the record
// has moved on, unless the app says which version it read. A field the model marks immutable is fixed
// once the record exists.

const LABELLED = testModel({ name: "Post", tableName: "posts", label: "Post", labelPlural: "Posts", fields: POST_FIELDS, versions: { drafts: false, labels: "semver" } })
const COUNTED = testModel({ name: "Post", tableName: "posts", label: "Post", labelPlural: "Posts", fields: POST_FIELDS, versions: { drafts: false } })

const submit = (root: ParentNode): HTMLButtonElement => elementOf(root, "button[type=submit]", HTMLButtonElement)
const titleBox = (root: ParentNode): HTMLInputElement => elementOf(root, "input#field-title", HTMLInputElement)

/** The answers `current_version` gives, in order, with the last repeated; and a log of the calls. */
function currentVersions(...answers: unknown[]): { rule: Answer; calls: () => number } {
  let calls = 0
  const rule: Answer = ({ url }) => {
    if (!url.pathname.endsWith("/rpc/current_version")) return null
    const answer = answers[Math.min(calls, answers.length - 1)]
    calls += 1
    return answer instanceof Response ? answer : Response.json(answer)
  }
  return { rule, calls: () => calls }
}

describe("AutoForm: the version a save is made against", () => {
  it("is the label current_version gave, on a model that labels its versions", async () => {
    const current = currentVersions({ version: 4, label: "1.0.3" })
    const { container, writes } = await showForm(<AutoForm model="posts" id="p1" />, { rows: [A_POST], models: testModels(LABELLED, AUTHORS), rules: [current.rule] })
    await type(titleBox(container), "Changed")
    await click(submit(container))
    expect(writes[0]?.expected).toBe("1.0.3")
  })

  it("is the number current_version gave, on a model that keeps no labels", async () => {
    const current = currentVersions({ version: 4, label: null })
    const { container, writes } = await showForm(<AutoForm model="posts" id="p1" />, { rows: [A_POST], models: testModels(COUNTED, AUTHORS), rules: [current.rule] })
    await type(titleBox(container), "Changed")
    await click(submit(container))
    expect(writes[0]?.expected).toBe("4")
  })

  it("is the app's own expectedVersion when it passes one, and current_version is not asked", async () => {
    const current = currentVersions({ version: 4, label: "1.0.3" })
    const { container, writes } = await showForm(<AutoForm model="posts" id="p1" expectedVersion="1.0.0" />, { rows: [A_POST], models: testModels(LABELLED, AUTHORS), rules: [current.rule] })
    await type(titleBox(container), "Changed")
    await click(submit(container))
    expect(writes[0]?.expected).toBe("1.0.0")
    expect(current.calls()).toBe(0)
  })

  it("is read again after a save, so the next save is made against the version the first one made", async () => {
    const current = currentVersions({ version: 4, label: "1.0.3" }, { version: 5, label: "1.0.4" })
    const { container, writes } = await showForm(<AutoForm model="posts" id="p1" />, { rows: [A_POST], models: testModels(LABELLED, AUTHORS), rules: [current.rule] })
    await type(titleBox(container), "One")
    await click(submit(container))
    await type(titleBox(container), "Two")
    await click(submit(container))
    expect(writes.map((write) => write.expected)).toEqual(["1.0.3", "1.0.4"])
  })

  it("is left out, and the save still goes, when current_version cannot be read", async () => {
    const current = currentVersions(new Response(JSON.stringify({ code: "42501", message: "denied" }), { status: 403 }))
    const { container, writes } = await showForm(<AutoForm model="posts" id="p1" />, { rows: [A_POST], models: testModels(LABELLED, AUTHORS), rules: [current.rule] })
    await type(titleBox(container), "Changed")
    await click(submit(container))
    expect(writes).toHaveLength(1)
    expect(writes[0]?.expected).toBeNull()
  })

  it("is not asked for a model that keeps no versions, or for a new record", async () => {
    const current = currentVersions({ version: 4, label: "1.0.3" })
    await showForm(<AutoForm model="posts" id="p1" />, { rows: [A_POST], rules: [current.rule] })
    await showForm(<AutoForm model="posts" />, { models: testModels(LABELLED, AUTHORS), rules: [current.rule] })
    expect(current.calls()).toBe(0)
  })
})

describe("AutoForm: the version is read before the record", () => {
  const paths = (sent: { url: URL; method: string }[]): string[] => sent.map((request) => `${request.method} ${request.url.pathname}`)
  const isRecordRead = (entry: string): boolean => entry.startsWith("GET") && entry.endsWith("/posts")
  const isVersionRead = (entry: string): boolean => entry.endsWith("/rpc/current_version")

  it("asks for the version first, and only then for the record", async () => {
    const current = currentVersions({ version: 4, label: "1.0.3" })
    const { sent } = await showForm(<AutoForm model="posts" id="p1" />, { rows: [A_POST], models: testModels(LABELLED, AUTHORS), rules: [current.rule] })
    const order = paths(sent)
    expect(order.findIndex(isVersionRead)).toBeGreaterThanOrEqual(0)
    expect(order.findIndex(isVersionRead)).toBeLessThan(order.findIndex(isRecordRead))
  })

  it("is refused as a conflict when the record moves on between the two reads, rather than overwriting it", async () => {
    let label = "1.0.3"
    const server: Answer[] = [
      ({ url }) => (url.pathname.endsWith("/rpc/current_version") ? Response.json({ version: 4, label }) : null),
      // Someone saves the record just as it is read: the version is 1.0.4 from here on.
      ({ url, method }) => { if (method === "GET" && url.pathname.endsWith("/posts")) label = "1.0.4"; return null },
    ]
    const { container, writes } = await showForm(<AutoForm model="posts" id="p1" />, {
      rows: [A_POST],
      models: testModels(LABELLED, AUTHORS),
      rules: server,
      onWrite: (write) => (write.expected === label ? null : Response.json({ code: "version_conflict", message: "The record changed.", expected_version: write.expected, current_version: label }, { status: 409 })),
    })
    await type(titleBox(container), "Changed")
    await click(submit(container))
    expect(writes[0]?.expected).toBe("1.0.3")
    expect(container.textContent).toContain("The record changed.")
  })

  it("reads the version again before it reads the record again after a save", async () => {
    const current = currentVersions({ version: 4, label: "1.0.3" }, { version: 5, label: "1.0.4" })
    const { container, sent } = await showForm(<AutoForm model="posts" id="p1" />, { rows: [A_POST], models: testModels(LABELLED, AUTHORS), rules: [current.rule] })
    await type(titleBox(container), "Changed")
    await click(submit(container))
    const order = paths(sent)
    const written = order.findIndex((entry) => entry.startsWith("PATCH"))
    const after = order.slice(written + 1)
    expect(after.findIndex(isVersionRead)).toBeGreaterThanOrEqual(0)
    expect(after.findIndex(isVersionRead)).toBeLessThan(after.map(isRecordRead).lastIndexOf(true))
  })

  it("does not read the version for a record the app handed in, which was read before the form was", async () => {
    const current = currentVersions({ version: 4, label: "1.0.3" })
    await showForm(<AutoForm model="posts" record={A_POST} />, { models: testModels(LABELLED, AUTHORS), rules: [current.rule] })
    expect(current.calls()).toBe(0)
  })
})

describe("AutoForm: a field the model marks immutable", () => {
  const MODEL = testModel({
    name: "Post",
    tableName: "posts",
    label: "Post",
    labelPlural: "Posts",
    fields: POST_FIELDS.map((field) => (field.name === "title" ? testField({ ...field, immutable: true }) : field)),
  })
  const models = testModels(MODEL, AUTHORS)

  it("is typed on a new record and sent", async () => {
    const { container, writes } = await showForm(<AutoForm model="posts" />, { models })
    expect(titleBox(container).disabled || titleBox(container).readOnly).toBe(false)
    await type(titleBox(container), "Hello")
    await click(submit(container))
    expect(writes[0]?.body).toMatchObject({ title: "Hello" })
  })

  it("is read only on a record that exists, and never sent", async () => {
    const { container, writes } = await showForm(<AutoForm model="posts" id="p1" />, { rows: [A_POST], models })
    expect(titleBox(container).disabled || titleBox(container).readOnly).toBe(true)
    await type(elementOf(container, "textarea#field-body", HTMLTextAreaElement), "A longer body")
    await click(submit(container))
    expect(writes[0]?.body).toEqual({ body: "A longer body" })
  })
})
