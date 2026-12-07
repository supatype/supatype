// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest"
import { act, isolateEachTest, refusal, settle } from "./support.js"
import type { RecordForm } from "../../src/auto/form/use-record-form.js"
import { A_POST, PLACES, POSTS, POST_FIELDS, postsServer, probeForm, refusedWith } from "./form-support.js"
import { testField, testModel, testModels } from "./support.js"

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
  it("sends every request under the signed-in person's token", async () => {
    const server = postsServer({ rows: [A_POST] })
    const form = await probeForm("posts", { id: "p1" })
    await typeAndSave(form, { title: "Changed" })
    expect(server.sent.length).toBeGreaterThan(1)
    expect(server.sent.every((r) => r.authorization?.startsWith("Bearer ") === true && r.authorization !== "Bearer anon-key")).toBe(true)
  })

  it("writes a record this person may create but not read, in one request", async () => {
    const server = postsServer({ onWrite: (w) => (w.prefer?.includes("return=representation") === true ? refusal(403, "permission denied") : null) })
    const form = await probeForm("places", {}, testModels(PLACES))
    await act(() => { form.now().setValue("code", "LON") })
    let result: Awaited<ReturnType<RecordForm["save"]>> | undefined
    await act(async () => { result = await form.now().save() })
    expect(result).toMatchObject({ ok: true, sent: true })
    expect(server.writes).toHaveLength(1)
  })

  it("saves twice in a row under write-only access, each with only its own values", async () => {
    const server = postsServer()
    const form = await probeForm("posts")
    await typeAndSave(form, { title: "One" })
    await typeAndSave(form, { views: 2 })
    expect(server.writes.map((w) => w.body)).toEqual([{ title: "One" }, { views: 2 }])
  })

  it("writes once, without asking for the row back, and shows the server's words when it refuses", async () => {
    const server = postsServer({ onWrite: () => refusal(403, "row-level security policy") })
    const form = await probeForm("posts")
    const result = await typeAndSave(form, { title: "Hi" })
    expect(result.ok).toBe(false)
    expect(form.now().message).toBe("row-level security policy")
    expect(server.writes).toHaveLength(1)
    expect(server.writes[0]?.prefer ?? "").not.toContain("return=representation")
  })
})

describe("useRecordForm: while a save is under way", () => {
  /** A server that holds the first write until `release` is called. */
  function heldWrite() {
    let release: (r: Response) => void = () => undefined
    const pending = new Promise<Response>((resolve) => { release = resolve })
    return { pending, release: () => { release(new Response(null, { status: 204 })) } }
  }

  it("keeps what is typed while the save is in flight, as a change still to save", async () => {
    const held = heldWrite()
    const server = postsServer({ onWrite: () => held.pending })
    const form = await probeForm("posts")
    await act(() => { form.now().setValue("title", "Hi") })
    let first: Promise<unknown> = Promise.resolve()
    await act(() => { first = form.now().save() })
    await act(() => { form.now().setValue("body", "typed meanwhile") })
    held.release()
    await act(async () => { await first })
    await settle()
    expect(form.now().values).toEqual({ body: "typed meanwhile" })
    expect(form.now().hasChanges).toBe(true)
    expect(server.writes).toHaveLength(1)
  })

  it("writes once when save is called twice before the first answer", async () => {
    const held = heldWrite()
    const server = postsServer({ onWrite: () => held.pending })
    const form = await probeForm("posts")
    await act(() => { form.now().setValue("title", "Hi") })
    let calls: Array<Promise<unknown>> = []
    await act(() => { calls = [form.now().save(), form.now().save()] })
    held.release()
    await act(async () => { await Promise.all(calls) })
    expect(calls[0]).toBe(calls[1])
    expect(server.writes).toHaveLength(1)
  })

  it("is not saving once the answer has come, even when the server refused", async () => {
    postsServer({ onWrite: () => refusedWith(500, { message: "down", code: "53100" }) })
    const form = await probeForm("posts")
    await typeAndSave(form, { title: "Hi" })
    expect(form.now().saving).toBe(false)
  })
})

describe("useRecordForm: moving from one record to another", () => {
  it("drops what was typed on the first record, and saves nothing of it to the second", async () => {
    let release: (r: Response) => void = () => undefined
    const pendingRead = new Promise<Response>((resolve) => { release = resolve })
    const server = postsServer({
      rows: [A_POST],
      rules: [({ method, url }) => (method === "GET" && url.search.includes("id=eq.p2") ? pendingRead : null)],
    })
    const form = await probeForm("posts", { id: "p1" })
    await act(() => { form.now().setValue("title", "Typed on one") })
    await form.change({ id: "p2" })
    expect(form.now().status).toBe("loading")
    let early: Awaited<ReturnType<RecordForm["save"]>> | undefined
    await act(async () => { early = await form.now().save() })
    expect(early?.ok).toBe(false)
    release(Response.json([{ ...A_POST, id: "p2" }]))
    await settle()
    expect(form.now().status).toBe("ready")
    expect(form.now().changed).toEqual({})
    const result = await typeAndSave(form, {})
    expect(result).toMatchObject({ ok: true, sent: false })
    expect(server.writes).toEqual([])
  })

  it("starts a new record clean when the form moves from an existing one to none", async () => {
    postsServer({ rows: [A_POST] })
    const form = await probeForm("posts", { id: "p1" })
    await act(() => { form.now().setValue("title", "Typed") })
    await form.change({})
    expect(form.now().mode).toBe("create")
    expect(form.now().values).toEqual({})
  })
})

describe("useRecordForm: after a save of an existing record", () => {
  it("reads the record again, and a second save compares with what the first stored", async () => {
    const rows: Record<string, unknown>[] = [{ ...A_POST }]
    const server = postsServer({ rows, onWrite: (w) => { Object.assign(rows[0] ?? {}, w.body); return null } })
    const form = await probeForm("posts", { id: "p1" })
    const reads = (): number => server.sent.filter((r) => r.method === "GET").length
    const before = reads()
    await typeAndSave(form, { title: "Second" })
    expect(reads()).toBe(before + 1)
    expect(form.now().values["title"]).toBe("Second")
    await typeAndSave(form, { views: 9 })
    expect(server.writes.map((w) => w.body)).toEqual([{ title: "Second" }, { views: 9 }])
    expect(form.now().values).toMatchObject({ title: "Second", views: 9 })
  })

  it("still counts the save as done when reading the record again is refused", async () => {
    let refuseReads = false
    const server = postsServer({ rows: [A_POST], rules: [({ method }) => (refuseReads && method === "GET" ? refusal(403, "permission denied") : null)] })
    const form = await probeForm("posts", { id: "p1" })
    refuseReads = true
    const result = await typeAndSave(form, { title: "Changed" })
    expect(result).toMatchObject({ ok: true, sent: true })
    expect(form.now().status).toBe("ready")
    expect(form.now().message).toBeNull()
    expect(server.writes).toHaveLength(1)
  })

  it("reads only the columns the form uses", async () => {
    const server = postsServer({ rows: [A_POST] })
    await probeForm("posts", { id: "p1" })
    const read = server.sent.find((r) => r.method === "GET")
    expect(read?.url.searchParams.get("select")).toBe("id,title,body,views,author_id,created_at")
  })
})

describe("useRecordForm: the hook alone runs a form", () => {
  it("hands the app the result through handleSubmit, onSuccess and onFailure", async () => {
    const onSuccess = vi.fn()
    const onFailure = vi.fn()
    postsServer()
    const form = await probeForm("posts", { onSuccess, onFailure })
    await act(() => { form.now().setValue("title", "Hi") })
    const preventDefault = vi.fn()
    await act(() => { form.now().handleSubmit({ preventDefault }) })
    await settle()
    expect(preventDefault).toHaveBeenCalled()
    expect(onSuccess).toHaveBeenCalledTimes(1)
    await act(() => { form.now().setValue("title", "a title that is far too long") })
    await act(() => { form.now().handleSubmit() })
    await settle()
    expect(onFailure).toHaveBeenCalledTimes(1)
  })

  it("gives the same setValue, save and handleSubmit on every draw, so an input is not redrawn for them", async () => {
    postsServer()
    const form = await probeForm("posts")
    const first = form.now()
    await act(() => { form.now().setValue("title", "Hi") })
    const later = form.now()
    expect([later.setValue, later.save, later.handleSubmit]).toEqual([first.setValue, first.save, first.handleSubmit])
    expect(later.setValue).toBe(first.setValue)
    expect(later.save).toBe(first.save)
    expect(later.handleSubmit).toBe(first.handleSubmit)
  })
})

describe("the field a check constraint is about", () => {
  const field = (name: string) => ({ ...POST_FIELDS[0]!, name, label: name, widget: "text" as const })
  const model = (names: string[]) => testModels({ ...POSTS, fields: names.map(field) })
  const refuse = (constraint: string) => refusedWith(409, { message: `new row for relation "posts" violates check constraint "${constraint}"`, code: "23514" })

  it.each([
    ["a snake_case field", ["id", "start_date", "date"], "posts_start_date_check", "start_date"],
    ["a field whose name is inside another's", ["id", "post", "title"], "posts_title_check", "title"],
    ["a field named like the constraint's suffix", ["id", "check", "title"], "posts_title_check", "title"],
  ])("finds %s", async (_name, names, constraint, expected) => {
    postsServer({ onWrite: () => refuse(constraint) })
    const form = await probeForm("posts", {}, model(names))
    await typeAndSave(form, { [expected]: "x" })
    expect(form.now().errors).toEqual({ [expected]: "is not an allowed value" })
  })

  it("names no field when none matches whole", async () => {
    postsServer({ onWrite: () => refuse("posts_startdate_check") })
    const form = await probeForm("posts", {}, model(["id", "start", "date"]))
    await typeAndSave(form, { start: "x" })
    expect(form.now().errors).toEqual({})
  })
})

describe("useRecordForm: the model", () => {
  it("throws, saying what to run, for a table it has no details for", async () => {
    postsServer()
    await expect(probeForm("nothing")).rejects.toThrow("supatype generate")
  })
})

describe("useRecordForm: a switch nobody touched", () => {
  const FLAGS = testModels(testModel({
    name: "Flag",
    tableName: "posts",
    fields: [
      testField({ name: "title", label: "Title", widget: "text", required: true }),
      testField({ name: "published", label: "Published", widget: "boolean", required: true }),
      testField({ name: "pinned", label: "Pinned", widget: "boolean" }),
    ],
  }))

  it("is saved as the no the switch shows, when the model requires an answer", async () => {
    const server = postsServer()
    const form = await probeForm("posts", {}, FLAGS)
    await typeAndSave(form, { title: "Hello" })
    expect(server.writes[0]?.body).toEqual({ title: "Hello", published: false })
  })

  it("leaves a switch the model does not require alone", async () => {
    const server = postsServer()
    const form = await probeForm("posts", {}, FLAGS)
    await typeAndSave(form, { title: "Hello" })
    expect(server.writes[0]?.body).not.toHaveProperty("pinned")
  })

  it("keeps the answer the app or the person gave", async () => {
    const server = postsServer()
    const form = await probeForm("posts", { defaultValues: { published: true } }, FLAGS)
    await typeAndSave(form, { title: "Hello" })
    expect(server.writes[0]?.body).toEqual({ title: "Hello", published: true })
  })
})
