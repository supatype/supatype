// @vitest-environment jsdom
import React from "react"
import { editors } from "../../src/auto/editors.js"
import { beforeAll, describe, expect, it } from "vitest"
import { RelationInput } from "../../src/auto/inputs/RelationInput.js"
import { HasManyInput } from "../../src/auto/inputs/HasManyInput.js"
import { FileFieldInput } from "../../src/auto/inputs/FileFieldInput.js"
import { ImageInput } from "../../src/auto/inputs/ImageInput.js"
import { INPUT_CASES, elementOfCase, rows } from "./all-inputs.js"
import { USER_TOKEN, advance, button, choose, click, elementOf, inputProps, isolateEachTest, refusal, settle, showInput, testField, testModel, testModels, editorsLoaded, type Answer, type Sent } from "./support.js"

/**
 * The inputs that read or write through the API do it as the person signed in, with the access
 * their rules give them. A request goes out under that person's token and no other; a refusal is
 * not swallowed or thrown, it is said in the server's words and the field keeps its value. The
 * other inputs reach no server.
 */

isolateEachTest()

beforeAll(() => {
  Object.defineProperty(Range.prototype, "getClientRects", { configurable: true, value: () => [] })
  Object.defineProperty(Range.prototype, "getBoundingClientRect", { configurable: true, value: () => new DOMRect() })
})

// Loaded before the first test, so that a busy machine does not spend one test's time limit on
// CodeMirror and Lexical. A test that ran out while they loaded also failed the tests after it.
beforeAll(async () => {
  await Promise.all([import("../../src/auto/inputs/editors/code-editor.js"), import("../../src/auto/inputs/editors/rich-text-editor.js")])
}, 60_000)

const BEARER = `Bearer ${USER_TOKEN}`
const API_INPUTS = ["RelationInput", "HasManyInput", "FileFieldInput", "ImageInput"]

/** A server that answers only the signed-in person's token, and refuses anything else. */
const onlyThisPerson: Answer = ({ authorization }) => (authorization === BEARER ? null : refusal(401, "wrong credentials"))

/** A server whose rules let the person read nothing and write nothing. */
const refuseEverything: Answer = ({ url }) => (url.pathname.includes("/rest/v1/") || url.pathname.includes("/storage/v1/") ? refusal(403, "permission denied") : null)

const storage: Answer = ({ url, method }) => {
  if (url.pathname.includes("/storage/v1/object/list/")) return Response.json([])
  if (method === "POST" && url.pathname.includes("/storage/v1/object/")) return Response.json({ Key: url.pathname })
  return null
}

describe("each input, signed in with narrow access", () => {
  it.each(INPUT_CASES)("$name sends only the signed-in person's token, and nothing at all unless it must", async (c) => {
    const { container, sent } = await showInput(elementOfCase(c), {
      ...(c.models !== undefined && { models: c.models }),
      editors,
      rules: [onlyThisPerson, rows, storage],
    })
    await editorsLoaded()
    await advance(50)
    const wrongPerson = sent.filter((r) => r.authorization !== BEARER)
    expect(wrongPerson).toEqual([])
    if (!API_INPUTS.includes(c.name)) expect(sent).toEqual([])
  })

  it.each(["RelationInput", "HasManyInput"])("%s reads what it shows as the person", async (name) => {
    const c = INPUT_CASES.find((x) => x.name === name)
    if (c === undefined) throw new Error(name)
    const { sent } = await showInput(elementOfCase(c, { value: name === "RelationInput" ? "t1" : c.props.value }), { ...(c.models !== undefined && { models: c.models }), rules: [onlyThisPerson, rows] })
    expect(sent.length).toBeGreaterThan(0)
    expect(sent.every((r) => r.authorization === BEARER)).toBe(true)
  })
})

describe("the linked record picker, when the person may not read the table", () => {
  const THING = testField({ name: "thing", label: "Thing", widget: "relation", options: { target: "things", displayField: "name" } })
  const MODELS = testModels(testModel({ name: "thing", tableName: "things", primaryKey: ["code"] }))

  it("says why the list is empty, in the server's words, and lists nothing", async () => {
    const p = inputProps(THING)
    const { container } = await showInput(<RelationInput {...p} />, { models: MODELS, rules: [refuseEverything] })
    await click(elementOf(container, "[role=combobox]", HTMLElement))
    await advance(50)
    expect(container.querySelector("[role=alert]")?.textContent).toContain("permission denied")
    expect(container.querySelectorAll("[role=option]")).toHaveLength(0)
    expect(p.onChange).not.toHaveBeenCalled()
  })

  it("keeps a picked id it cannot read, shown short, and does not throw", async () => {
    const id = "00000000-0000-4000-8000-000000000001"
    const { container } = await showInput(<RelationInput {...inputProps(THING, id)} />, { models: MODELS, rules: [refuseEverything] })
    await settle()
    expect(container.textContent).toContain("00000000…")
  })
})

describe("a has-many field, when the person may not read the other table", () => {
  const POSTS = testField({ name: "posts", label: "Posts", widget: "multirelation", options: { target: "post", cardinality: "hasMany" } })
  const AUTHOR = testModel({ name: "Author", tableName: "author", fields: [POSTS] })
  const POST = testModel({ name: "Post", tableName: "post", fields: [testField({ name: "author_id", widget: "relation", options: { target: "author", cardinality: "belongsTo", foreignKey: "author_id" } })] })

  it("says it was refused instead of showing an empty list as if there were no rows", async () => {
    const { container } = await showInput(<HasManyInput {...inputProps(POSTS, undefined, { record: { id: "a1" } })} />, { models: testModels(AUTHOR, POST), rules: [refuseEverything] })
    await settle()
    expect(container.querySelector("[role=alert]")?.textContent).toContain("permission denied")
  })
})

/** The uploads a view sent: the writes to storage, not the listings. */
const writes = (sent: Sent[]): Sent[] => sent.filter((r) => r.method === "POST" && r.url.pathname.includes("/storage/v1/object/") && !r.url.pathname.includes("/list/"))

describe("the file and image inputs, when the person may not write to the bucket", () => {
  const pdf = (): File => new File(["x"], "spec.pdf", { type: "application/pdf" })

  it("a file upload is attempted as the person, refused, and said; the field keeps its value", async () => {
    const p = inputProps(testField({ name: "doc", label: "Document", widget: "file", options: { bucket: "files" } }), null)
    const { container, sent } = await showInput(<FileFieldInput {...p} />, { rules: [refuseEverything] })
    await choose(elementOf(container, "[data-part=FileInput]", HTMLInputElement), [pdf()])
    expect(writes(sent)).toHaveLength(1)
    expect(writes(sent)[0]?.authorization).toBe(BEARER)
    expect(container.querySelector("[role=alert]")?.textContent).toContain("permission denied")
    expect(p.onChange).not.toHaveBeenCalled()
  })

  it("an image upload is attempted as the person, refused, and said; the field keeps its value", async () => {
    const p = inputProps(testField({ name: "cover", label: "Cover", widget: "image", options: { bucket: "images" } }), null)
    const { container, sent } = await showInput(<ImageInput {...p} />, { rules: [refuseEverything] })
    await choose(elementOf(container, "[data-part=FileInput]", HTMLInputElement), [new File(["x"], "pic.png", { type: "image/png" })])
    expect(writes(sent)).toHaveLength(1)
    expect(writes(sent)[0]?.authorization).toBe(BEARER)
    expect(container.querySelector("[role=alert]")?.textContent).toContain("permission denied")
    expect(p.onChange).not.toHaveBeenCalled()
  })

  it("the bucket picker says why a folder it may not list is empty", async () => {
    const { container, sent } = await showInput(<ImageInput {...inputProps(testField({ name: "cover", label: "Cover", widget: "image", options: { bucket: "images" } }), null)} />, { rules: [refuseEverything] })
    await click(button(container, "Select from bucket"))
    await advance(50)
    expect(sent.some((r) => r.url.pathname.includes("/storage/v1/object/list/") && r.authorization === BEARER)).toBe(true)
    expect(document.body.querySelector("[data-part=Modal] [role=alert]")?.textContent).toContain("permission denied")
  })

  it("an upload by a person who may write is stored and handed to the form", async () => {
    const p = inputProps(testField({ name: "doc", label: "Document", widget: "file", options: { bucket: "files" } }), null)
    const { container, sent } = await showInput(<FileFieldInput {...p} />, { rules: [onlyThisPerson, storage] })
    await choose(elementOf(container, "[data-part=FileInput]", HTMLInputElement), [pdf()])
    expect(writes(sent)[0]?.authorization).toBe(BEARER)
    expect(p.onChange).toHaveBeenCalledWith(expect.objectContaining({ bucket: "files" }))
  })
})
