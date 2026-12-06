// @vitest-environment jsdom
import { describe, expect, it } from "vitest"
import { act, isolateEachTest, refusal, settle } from "./support.js"
import { A_POST, PLACES, POSTS, POST_FIELDS, postsServer, probeForm, refusedWith } from "./form-support.js"
import { testModels } from "./support.js"

isolateEachTest()

/** Edit one field as the person would, then save, in one act so the hook's state is current. */
async function typeAndSave(form: Awaited<ReturnType<typeof probeForm>>, edits: Record<string, unknown>) {
  await act(() => { for (const [name, value] of Object.entries(edits)) form.now().setValue(name, value) })
  let result: Awaited<ReturnType<ReturnType<typeof form.now>["save"]>> | undefined
  await act(async () => { result = await form.now().save() })
  await settle()
  if (result === undefined) throw new Error("no result")
  return result
}

describe("useRecordForm: a new record", () => {
  it("starts from the default values and sends what was typed beside them", async () => {
    const server = postsServer()
    const form = await probeForm("posts", { defaultValues: { views: 0 } })
    expect(form.now().mode).toBe("create")
    expect(form.now().status).toBe("ready")
    expect(form.now().values).toEqual({ views: 0 })
    const result = await typeAndSave(form, { title: "Hello" })
    expect(result.ok).toBe(true)
    expect(server.sent.filter((r) => r.method === "GET")).toEqual([])
    expect(server.writes).toHaveLength(1)
    expect(server.writes[0]).toMatchObject({ method: "POST", body: { title: "Hello", views: 0 } })
  })

  it("asks for the stored row back and gives it to the app", async () => {
    postsServer({ rows: [{ id: "new-1" }] })
    const form = await probeForm("posts")
    const result = await typeAndSave(form, { title: "Hi" })
    expect(result.ok && result.record).toEqual({ id: "new-1", title: "Hi" })
  })

  it("starts over after a record is made", async () => {
    postsServer()
    const form = await probeForm("posts", { defaultValues: { views: 1 } })
    await typeAndSave(form, { title: "Hi" })
    expect(form.now().values).toEqual({ views: 1 })
    expect(form.now().hasChanges).toBe(false)
  })

  it("writes a belongs-to link to its foreign key column, and a blank text as null", async () => {
    const server = postsServer()
    const form = await probeForm("posts")
    await typeAndSave(form, { author: "a2", body: "" })
    expect(server.writes[0]?.body).toEqual({ author_id: "a2", body: null })
  })
})

describe("useRecordForm: a record that exists", () => {
  it("reads the record by its key as the signed-in person, and shows its values", async () => {
    const server = postsServer({ rows: [A_POST] })
    const form = await probeForm("posts", { id: "p1" })
    expect(form.now().mode).toBe("edit")
    expect(form.now().status).toBe("ready")
    expect(form.now().values["title"]).toBe("Hello")
    expect(form.now().values["author"]).toBe("a1")
    const read = server.sent.find((r) => r.method === "GET")
    expect(read?.url.search).toContain("id=eq.p1")
    expect(read?.url.search).toContain("limit=1")
  })

  it("says so when there is no such record", async () => {
    postsServer({ rows: [] })
    const form = await probeForm("posts", { id: "nope" })
    expect(form.now().status).toBe("missing")
  })

  it("says why when the server will not let this person read it", async () => {
    postsServer({ rules: [() => refusal(403, "permission denied")] })
    const form = await probeForm("posts", { id: "p1" })
    expect(form.now().status).toBe("failed")
    expect(form.now().loadError?.message).toBe("permission denied")
  })

  it("sends only the fields that changed, by the record's own key", async () => {
    const server = postsServer({ rows: [A_POST] })
    const form = await probeForm("posts", { id: "p1" })
    await typeAndSave(form, { title: "Changed" })
    expect(server.writes).toHaveLength(1)
    expect(server.writes[0]).toMatchObject({ method: "PATCH", body: { title: "Changed" } })
    expect(server.writes[0]?.query).toContain("id=eq.p1")
  })

  it("sends nothing for a field changed and changed back", async () => {
    const server = postsServer({ rows: [A_POST] })
    const form = await probeForm("posts", { id: "p1" })
    await act(() => { form.now().setValue("title", "Other"); form.now().setValue("title", "Hello") })
    expect(form.now().changed).toEqual({})
    const result = await typeAndSave(form, {})
    expect(result).toMatchObject({ ok: true, sent: false })
    expect(server.writes).toEqual([])
  })

  it("keeps what was saved when the same record is read again without a new answer", async () => {
    postsServer({ rows: [A_POST] })
    const form = await probeForm("posts", { id: "p1" })
    await typeAndSave(form, { title: "Changed" })
    expect(form.now().values["title"]).toBe("Changed")
    expect(form.now().changed).toEqual({})
  })

  it("ignores the default values", async () => {
    const server = postsServer({ rows: [A_POST] })
    const form = await probeForm("posts", { id: "p1", defaultValues: { views: 99 } })
    expect(form.now().values["views"]).toBe(3)
    await typeAndSave(form, { title: "Changed" })
    expect(server.writes[0]?.body).toEqual({ title: "Changed" })
  })

  it("finds a record by the columns given, and still writes by its key", async () => {
    const server = postsServer({ rows: [A_POST] })
    const form = await probeForm("posts", { findBy: { title: "Hello" } })
    expect(server.sent.find((r) => r.method === "GET")?.url.search).toContain("title=eq.Hello")
    await typeAndSave(form, { views: 4 })
    expect(server.writes[0]?.query).toContain("id=eq.p1")
    expect(server.writes[0]?.query).not.toContain("title")
  })

  it("never sends a read-only field, the key, or a many-to-many link", async () => {
    const server = postsServer({ rows: [A_POST] })
    const form = await probeForm("posts", { id: "p1" })
    await typeAndSave(form, { created_at: "2030-01-01", id: "other", tags: ["t1"], title: "Changed" })
    expect(server.writes[0]?.body).toEqual({ title: "Changed" })
  })

  it("says when the server accepted the write but changed no row", async () => {
    postsServer({ rows: [A_POST], onWrite: (w) => (w.prefer?.includes("return=representation") === true ? Response.json([]) : null) })
    const form = await probeForm("posts", { id: "p1" })
    const result = await typeAndSave(form, { title: "Changed" })
    expect(result.ok).toBe(false)
    expect(!result.ok && result.failure.message).toContain("No record was changed")
  })

  it("refuses a composite key given as one id", async () => {
    postsServer()
    const models = testModels({ ...POSTS, primaryKey: ["a", "b"] })
    await expect(probeForm("posts", { id: "p1" }, models)).rejects.toThrow("key has 2 columns")
  })
})

describe("useRecordForm: the checks", () => {
  const CASES: Array<[string, Record<string, unknown>, string, string]> = [
    ["a text over its maximum length", { title: "a title that is far too long" }, "title", "must be 10 characters or fewer (currently 28)"],
    ["a text under its minimum length", { title: "ok", body: "tiny" }, "body", "must be at least 5 characters (currently 4)"],
    ["a number under its minimum", { title: "ok", views: -1 }, "views", "must be 0 or more"],
  ]

  it.each(CASES)("refuses %s before anything is sent, on its field", async (_name, edits, field, words) => {
    const server = postsServer()
    const form = await probeForm("posts")
    const result = await typeAndSave(form, edits)
    expect(result.ok).toBe(false)
    expect(server.writes).toEqual([])
    expect(form.now().errors[field]).toBe(words)
    expect(form.now().message).toContain(words)
    expect(!result.ok && result.failure.error).toBeNull()
  })

  it("passes a record that meets every bound", async () => {
    const server = postsServer()
    const form = await probeForm("posts")
    expect((await typeAndSave(form, { title: "ok", body: "long enough", views: 0 })).ok).toBe(true)
    expect(server.writes).toHaveLength(1)
  })

  it("takes an error away when its field is edited", async () => {
    postsServer()
    const form = await probeForm("posts")
    await typeAndSave(form, { title: "a title that is far too long" })
    await act(() => { form.now().setValue("title", "short") })
    expect(form.now().errors["title"]).toBeUndefined()
  })

  it("checks input a duration or point input could not read", async () => {
    const field = (name: string, widget: "duration" | "geopoint") => ({ ...POST_FIELDS[0]!, name, label: name, widget })
    const models = testModels({ ...POSTS, fields: [...POST_FIELDS, field("length", "duration"), field("where", "geopoint")] })
    postsServer()
    const form = await probeForm("posts", {}, models)
    await typeAndSave(form, { length: "abc", where: { lat: "95", lng: "0" } })
    expect(Object.keys(form.now().errors).sort()).toEqual(["length", "where"])
  })
})

describe("useRecordForm: a refused save", () => {
  it("puts the server's message on the form and nothing beside a field it does not name", async () => {
    postsServer({ onWrite: () => refusedWith(500, { message: "the disk is full", code: "53100" }) })
    const form = await probeForm("posts")
    const result = await typeAndSave(form, { title: "Hi" })
    expect(result.ok).toBe(false)
    expect(form.now().message).toBe("the disk is full")
    expect(form.now().errors).toEqual({})
    expect(!result.ok && result.failure.error?.code).toBe("53100")
  })

  it("puts words beside the field the server's answer names by its column", async () => {
    postsServer({
      onWrite: () => refusedWith(409, { message: 'duplicate key value violates unique constraint "posts_title_key"', code: "23505", details: "Key (title)=(Hi) already exists." }),
    })
    const form = await probeForm("posts")
    await typeAndSave(form, { title: "Hi" })
    expect(form.now().message).toContain("duplicate key value")
    expect(form.now().errors).toEqual({ title: "is already used by another record" })
  })

  it("puts the server's words beside the field a validator names", async () => {
    postsServer({ onWrite: () => refusedWith(400, { message: "That title is not allowed", code: "VALIDATION", field: "title" }) })
    const form = await probeForm("posts")
    await typeAndSave(form, { title: "Hi" })
    expect(form.now().errors).toEqual({ title: "That title is not allowed" })
  })

  it("names the field behind a not-null and a foreign key refusal", async () => {
    postsServer({ onWrite: () => refusedWith(400, { message: 'null value in column "title" of relation "posts" violates not-null constraint', code: "23502" }) })
    const form = await probeForm("posts")
    await typeAndSave(form, { views: 1 })
    expect(form.now().errors).toEqual({ title: "is required" })
  })

  it("names the link a foreign key refusal is about", async () => {
    postsServer({ onWrite: () => refusedWith(409, { message: "violates foreign key constraint", code: "23503", details: 'Key (author_id)=(zz) is not present in table "authors".' }) })
    const form = await probeForm("posts")
    await typeAndSave(form, { author: "zz" })
    expect(form.now().errors).toEqual({ author: "points to a authors that does not exist" })
  })

  it("keeps what was typed so it can be tried again", async () => {
    postsServer({ onWrite: () => refusedWith(500, { message: "down", code: "53100" }) })
    const form = await probeForm("posts")
    await typeAndSave(form, { title: "Hi" })
    expect(form.now().values["title"]).toBe("Hi")
    expect(form.now().hasChanges).toBe(true)
  })
})

describe("useRecordForm: narrow access", () => {
  const readBackRefused = (w: { prefer: string | null }): Response | null =>
    w.prefer?.includes("return=representation") === true ? refusal(403, "permission denied") : null

  it("writes a record this person may create but not read, without asking for it back", async () => {
    const server = postsServer({ onWrite: readBackRefused })
    const form = await probeForm("places", {}, testModels(PLACES))
    await act(() => { form.now().setValue("code", "LON") })
    const result = await (async () => { let r; await act(async () => { r = await form.now().save() }); return r })()
    expect(result).toMatchObject({ ok: true, record: null })
    expect(server.writes.map((w) => w.prefer?.includes("return=representation") === true)).toEqual([true, false])
  })

  it("sends every request under the signed-in person's token", async () => {
    const server = postsServer({ rows: [A_POST] })
    const form = await probeForm("posts", { id: "p1" })
    await typeAndSave(form, { title: "Changed" })
    expect(server.sent.length).toBeGreaterThan(1)
    expect(server.sent.every((r) => r.authorization?.startsWith("Bearer ") === true && r.authorization !== "Bearer anon-key")).toBe(true)
  })

  it("tries a refused write once more without the read-back, then says the server's words", async () => {
    const server = postsServer({ onWrite: () => refusal(403, "row-level security policy") })
    const form = await probeForm("posts")
    const result = await typeAndSave(form, { title: "Hi" })
    expect(result.ok).toBe(false)
    expect(form.now().message).toBe("row-level security policy")
    expect(server.writes).toHaveLength(2)
  })
})

describe("useRecordForm: the model", () => {
  it("throws, saying what to run, for a table it has no details for", async () => {
    postsServer()
    await expect(probeForm("nothing")).rejects.toThrow("supatype generate")
  })

})
