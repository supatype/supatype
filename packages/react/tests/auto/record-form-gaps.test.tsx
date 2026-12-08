// @vitest-environment jsdom
import React from "react"
import { describe, expect, it, vi } from "vitest"
import type { MaskedField } from "@supatype/client"
import { SupatypeProvider } from "../../src/context.js"
import { useRecordForm, type RecordForm } from "../../src/auto/form/use-record-form.js"
import { act, isolateEachTest, mount, settle, testClient } from "./support.js"
import type { SaveFailure, SaveSuccess } from "../../src/auto/form/save-record.js"
import { A_POST, POST_MODELS, postsServer, probeForm, typeAndSave, type Write } from "./form-support.js"

isolateEachTest()

const STORED = { id: "n1", title: "Hi", body: null, views: null, author_id: null, created_at: "2026-01-01T00:00:00Z" }

/** A server that stores what it is sent as the row `n1`, and gives it back when asked to. */
function storingServer() {
  const answer = (w: Write): Response | null =>
    w.prefer?.includes("return=representation") === true ? Response.json([Object.assign({}, STORED, w.body)], { status: 201 }) : null
  return postsServer({ onWrite: answer })
}

describe("save() right after setValue", () => {
  it("sends the value set in the same tick, for a new record", async () => {
    const server = postsServer()
    const form = await probeForm("posts")
    await act(() => { form.now().setValue("title", "Hi"); void form.now().save() })
    await settle()
    expect(server.writes).toHaveLength(1)
    expect(server.writes[0]?.body).toEqual({ title: "Hi" })
  })

  it("sends the value set in the same tick, for a record that exists", async () => {
    const server = postsServer({ rows: [A_POST] })
    const form = await probeForm("posts", { id: "p1" })
    await act(() => { form.now().setValue("title", "Changed"); form.now().setValue("views", 9); void form.now().save() })
    await settle()
    expect(server.writes).toHaveLength(1)
    expect(server.writes[0]?.body).toEqual({ title: "Changed", views: 9 })
  })

  it("checks the value set in the same tick", async () => {
    const server = postsServer()
    const form = await probeForm("posts")
    await act(() => { form.now().setValue("title", "a title that is far too long"); void form.now().save() })
    await settle()
    expect(server.writes).toEqual([])
    expect(form.now().errors["title"]).toContain("10 characters or fewer")
  })
})

describe("returnRecord", () => {
  it("asks for the columns back, resolves with the row and hands it to onSuccess as record", async () => {
    const onSuccess = vi.fn<(saved: SaveSuccess) => void>()
    const server = storingServer()
    const form = await probeForm("posts", { returnRecord: true, onSuccess })
    const result = await typeAndSave(form, { title: "Hi" })
    expect(server.writes[0]?.prefer).toContain("return=representation")
    expect(server.writes[0]?.query).toContain("select=id,title,body,views,author_id,created_at")
    expect(result.ok && result.record).toEqual(STORED)
    expect(onSuccess.mock.calls[0]?.[0]).toMatchObject({ mode: "create", changed: true, record: STORED })
  })

  it("moves a new record to editing the row that came back, without reading it again", async () => {
    const server = storingServer()
    const form = await probeForm("posts", { returnRecord: true, defaultValues: { views: 1 } })
    await typeAndSave(form, { title: "Hi" })
    expect(form.now().mode).toBe("edit")
    expect(form.now().recordKey).toBe('{"id":"n1"}')
    expect(form.now().values["title"]).toBe("Hi")
    expect(form.now().hasChanges).toBe(false)
    await typeAndSave(form, { views: 5 })
    expect(server.writes[1]).toMatchObject({ method: "PATCH", body: { views: 5 } })
    expect(server.writes[1]?.query).toContain("id=eq.n1")
    expect(server.sent.filter((r) => r.method === "GET")).toEqual([])
    expect(form.now().values["views"]).toBe(5)
  })

  it("starts over as before when it is off, and asks for nothing back", async () => {
    const server = storingServer()
    const form = await probeForm("posts", { defaultValues: { views: 1 } })
    const result = await typeAndSave(form, { title: "Hi" })
    expect(form.now().mode).toBe("create")
    expect(form.now().values).toEqual({ views: 1 })
    expect(server.writes[0]?.prefer ?? "").not.toContain("return=representation")
    expect(result.ok && result.record).toBeNull()
  })

  it("starts over when the server gives no row back", async () => {
    postsServer({ onWrite: () => new Response(null, { status: 204 }) })
    const form = await probeForm("posts", { returnRecord: true })
    const result = await typeAndSave(form, { title: "Hi" })
    expect(result.ok && result.record).toBeNull()
    expect(form.now().mode).toBe("create")
  })

  it("says why when the server refuses to give the row back, and keeps what was typed", async () => {
    postsServer({ onWrite: (w) => (w.prefer?.includes("return=representation") === true ? Response.json({ message: "permission denied", code: "42501" }, { status: 403 }) : null) })
    const form = await probeForm("posts", { returnRecord: true })
    const result = await typeAndSave(form, { title: "Hi" })
    expect(result.ok).toBe(false)
    expect(form.now().message).toBe("permission denied")
    expect(form.now().values["title"]).toBe("Hi")
  })
})

describe("validate", () => {
  it("puts its messages beside the fields and blocks the save", async () => {
    const server = postsServer()
    const onFailure = vi.fn<(failure: SaveFailure) => void>()
    const validate = vi.fn((values: Record<string, unknown>) => (values["title"] === "Hi" ? { title: "Too short" } : undefined))
    const form = await probeForm("posts", { validate, onFailure })
    const result = await typeAndSave(form, { title: "Hi" })
    expect(result.ok).toBe(false)
    expect(server.writes).toEqual([])
    expect(form.now().errors).toEqual({ title: "Too short" })
    expect(form.now().message).toBe("Too short")
    expect(onFailure.mock.calls[0]?.[0]).toMatchObject({ error: null, fieldErrors: { title: "Too short" } })
    expect(validate).toHaveBeenCalledWith(expect.objectContaining({ title: "Hi" }))
  })

  it("may be async, and lets a save through when it says nothing, an empty map or blanks", async () => {
    const server = postsServer()
    const answers = [Promise.resolve(undefined), Promise.resolve({}), Promise.resolve({ title: "  ", body: undefined })]
    const form = await probeForm("posts", { validate: () => answers.shift() })
    for (const title of ["a", "b", "c"]) await typeAndSave(form, { title })
    expect(server.writes.map((w) => w.body)).toEqual([{ title: "a" }, { title: "b" }, { title: "c" }])
  })

  it("runs only after the built-in checks pass", async () => {
    const validate = vi.fn(() => undefined)
    postsServer()
    const form = await probeForm("posts", { validate })
    await typeAndSave(form, { title: "a title that is far too long" })
    expect(validate).not.toHaveBeenCalled()
    expect(form.now().errors["title"]).toContain("10 characters or fewer")
  })

  it("stops the save and says so when it throws", async () => {
    const server = postsServer()
    const form = await probeForm("posts", { validate: () => { throw new Error("the check broke") } })
    const result = await typeAndSave(form, { title: "Hi" })
    expect(result.ok).toBe(false)
    expect(server.writes).toEqual([])
    expect(form.now().message).toBe("the check broke")
  })
})

describe("setError and setMessage", () => {
  it("put words on a field and on the form, and are the same functions on every draw", async () => {
    postsServer()
    const form = await probeForm("posts")
    const first = form.now()
    await act(() => { form.now().setError("title", "Taken"); form.now().setMessage("Try again") })
    expect(form.now().errors).toEqual({ title: "Taken" })
    expect(form.now().message).toBe("Try again")
    expect([form.now().setError, form.now().setMessage]).toEqual([first.setError, first.setMessage])
  })

  it("take them away with null", async () => {
    postsServer()
    const form = await probeForm("posts")
    await act(() => { form.now().setError("title", "Taken"); form.now().setMessage("Try again") })
    await act(() => { form.now().setError("title", null); form.now().setMessage(null) })
    expect(form.now().errors).toEqual({})
    expect(form.now().message).toBeNull()
  })

  it("go the way the form's own do: a field's when it is edited, the rest when a save finishes", async () => {
    postsServer()
    const form = await probeForm("posts")
    await act(() => { form.now().setError("title", "Taken"); form.now().setError("body", "Odd"); form.now().setMessage("Try again") })
    await act(() => { form.now().setValue("title", "New") })
    expect(form.now().errors).toEqual({ body: "Odd" })
    expect(form.now().message).toBe("Try again")
    await typeAndSave(form, {})
    expect(form.now().errors).toEqual({})
    expect(form.now().message).toBeNull()
  })

  it("are replaced by a save that finishes, even one started in the same tick", async () => {
    const server = postsServer()
    const form = await probeForm("posts")
    await act(() => { form.now().setValue("title", "Hi"); form.now().setError("title", "Taken"); void form.now().save() })
    await settle()
    expect(server.writes).toHaveLength(1)
    expect(form.now().errors).toEqual({})
  })
})

describe("a save with nothing changed", () => {
  it("calls onSuccess with changed false, sends nothing and resolves the same way", async () => {
    const onSuccess = vi.fn<(saved: SaveSuccess) => void>()
    const server = postsServer({ rows: [A_POST] })
    const form = await probeForm("posts", { id: "p1", onSuccess })
    const result = await typeAndSave(form, {})
    expect(server.writes).toEqual([])
    expect(result).toMatchObject({ ok: true, changed: false, sent: false })
    expect(onSuccess).toHaveBeenCalledTimes(1)
    expect(onSuccess.mock.calls[0]?.[0]).toMatchObject({ mode: "edit", changed: false, record: null })
  })

  it("calls onSuccess with changed true on a real write", async () => {
    const onSuccess = vi.fn<(saved: SaveSuccess) => void>()
    postsServer({ rows: [A_POST] })
    const form = await probeForm("posts", { id: "p1", onSuccess })
    await typeAndSave(form, { title: "Changed" })
    expect(onSuccess.mock.calls[0]?.[0]).toMatchObject({ mode: "edit", changed: true })
  })
})

describe("record: a row in hand", () => {
  it("edits the row without reading it, and writes by its key", async () => {
    const server = postsServer()
    const form = await probeForm("posts", { record: A_POST })
    expect(form.now()).toMatchObject({ mode: "edit", status: "ready", recordKey: '{"id":"p1"}' })
    expect(form.now().values["title"]).toBe("Hello")
    await typeAndSave(form, { title: "Changed" })
    expect(server.sent.filter((r) => r.method === "GET")).toEqual([])
    expect(server.writes[0]).toMatchObject({ method: "PATCH", body: { title: "Changed" } })
    expect(server.writes[0]?.query).toContain("id=eq.p1")
  })

  it("holds what was saved, since no read will bring it back", async () => {
    postsServer()
    const form = await probeForm("posts", { record: A_POST })
    await typeAndSave(form, { title: "Changed" })
    expect(form.now().values["title"]).toBe("Changed")
    expect(form.now().hasChanges).toBe(false)
    expect((await typeAndSave(form, {})).ok).toBe(true)
  })

  it("throws, saying so, when given with an id or findBy", async () => {
    postsServer()
    await expect(probeForm("posts", { record: A_POST, id: "p1" })).rejects.toThrow("either a record or an id or findBy")
    await expect(probeForm("posts", { record: A_POST, findBy: { title: "Hello" } })).rejects.toThrow("either a record or an id or findBy")
  })

  it("throws when the row does not hold its key", async () => {
    postsServer()
    await expect(probeForm("posts", { record: { title: "No key" } })).rejects.toThrow("does not hold them all")
  })

  it("keeps what was typed when the same row comes again as a new object", async () => {
    postsServer()
    const form = await probeForm("posts", { record: A_POST })
    await act(() => { form.now().setValue("title", "Typed") })
    await form.change({ record: { ...A_POST } })
    expect(form.now().values["title"]).toBe("Typed")
    expect(form.now().changed).toEqual({ title: "Typed" })
  })

  it("loads another row, and drops what was typed, when the key differs", async () => {
    postsServer()
    const form = await probeForm("posts", { record: A_POST })
    await act(() => { form.now().setValue("title", "Typed") })
    await form.change({ record: { ...A_POST, id: "p2", title: "Second" } })
    expect(form.now().recordKey).toBe('{"id":"p2"}')
    expect(form.now().values["title"]).toBe("Second")
    expect(form.now().changed).toEqual({})
  })

  it("takes the columns that may be withheld from maskedFields, else cannot know", async () => {
    postsServer()
    const masked: MaskedField[] = [{ column: "body", scope: "identity" }]
    const row = { ...A_POST, body: null }
    const knowing = await probeForm("posts", { record: row, maskedFields: masked })
    expect(knowing.now().withheld).toEqual({ body: "hidden" })
    const unaware = await probeForm("posts", { record: row })
    expect(unaware.now().withheld).toEqual({})
  })
})

/** A server that holds every write until `release` is called, then answers it with `answer`. */
function heldServer(answer: (w: Write) => Response) {
  let release: () => void = () => undefined
  const gate = new Promise<void>((resolve) => { release = resolve })
  const server = postsServer({ onWrite: async (w) => { await gate; return answer(w) } })
  return { server, release }
}

const created = (w: Write): Response => Response.json([Object.assign({}, STORED, w.body)], { status: 201 })

describe("typing while a save is in flight", () => {
  it("survives the form moving on to the row that came back", async () => {
    const { server, release } = heldServer(created)
    const form = await probeForm("posts", { returnRecord: true })
    await act(() => { form.now().setValue("title", "Hi") })
    let first: Promise<unknown> = Promise.resolve()
    await act(() => { first = form.now().save() })
    await act(() => { form.now().setValue("views", 5) })
    release()
    await act(async () => { await first })
    await settle()
    expect(server.writes).toHaveLength(1)
    expect(form.now().mode).toBe("edit")
    expect(form.now().values["views"]).toBe(5)
    expect(form.now().changed).toEqual({ views: 5 })
  })
})

describe("a second save right after the first", () => {
  it.each([false, true])("writes the record once, with returnRecord %s", async (returnRecord) => {
    const server = storingServer()
    const form = await probeForm("posts", { returnRecord })
    await act(() => { form.now().setValue("title", "Hi") })
    await act(async () => { await form.now().save(); await form.now().save() })
    await settle()
    expect(server.writes.filter((w) => w.method === "POST")).toHaveLength(1)
    expect(server.writes).toHaveLength(1)
  })

  it("still sends the next change once the first save is on screen", async () => {
    const server = storingServer()
    const form = await probeForm("posts", { returnRecord: true })
    await typeAndSave(form, { title: "Hi" })
    await typeAndSave(form, { views: 2 })
    expect(server.writes.map((w) => w.method)).toEqual(["POST", "PATCH"])
  })
})

describe("changes made while a draw is waiting", () => {
  it("keeps one waiting in a transition when another is made after an urgent draw", async () => {
    postsServer()
    const into: { current: RecordForm | null } = { current: null }
    await mount(<SupatypeProvider client={testClient()} models={POST_MODELS}><Writing into={into} /></SupatypeProvider>)
    await act(() => {
      React.startTransition(() => { into.current?.setValue("body", "B") })
      into.current?.setMessage("go")
    })
    await settle()
    expect(into.current?.values).toMatchObject({ title: "A", body: "B" })
  })
})

/** A form that sets `title` once an urgent draw shows its message: a change made while another waits in a transition. */
function Writing({ into }: { into: { current: RecordForm | null } }): null {
  const form = useRecordForm("posts")
  into.current = form
  const { message, setValue } = form
  React.useEffect(() => { if (message === "go") setValue("title", "A") }, [message, setValue])
  return null
}

describe("returnRecord on a row in hand", () => {
  it("shows what the server stored, not what was sent", async () => {
    postsServer({ onWrite: () => Response.json([{ ...A_POST, title: "Stored" }], { status: 200 }) })
    const form = await probeForm("posts", { record: A_POST, returnRecord: true })
    await typeAndSave(form, { title: "typed" })
    expect(form.now().values["title"]).toBe("Stored")
    expect(form.now().hasChanges).toBe(false)
  })
})

describe("a fresher row passed while a save is in flight", () => {
  it("is shown, not the values the save sent", async () => {
    const { release } = heldServer(() => new Response(null, { status: 204 }))
    const form = await probeForm("posts", { record: A_POST })
    await act(() => { form.now().setValue("title", "Mine") })
    let first: Promise<unknown> = Promise.resolve()
    await act(() => { first = form.now().save() })
    await form.change({ record: { ...A_POST, title: "Fresh", views: 99 } })
    release()
    await act(async () => { await first })
    await settle()
    expect(form.now().values).toMatchObject({ title: "Fresh", views: 99 })
  })
})

describe("a save before the record is ready", () => {
  it("tells onFailure and the form, and sends nothing", async () => {
    const onFailure = vi.fn<(failure: SaveFailure) => void>()
    const server = postsServer({ rules: [({ method }) => (method === "GET" ? new Promise<Response>(() => undefined) : null)] })
    const form = await probeForm("posts", { id: "p1", onFailure })
    expect(form.now().status).toBe("loading")
    let result: Awaited<ReturnType<RecordForm["save"]>> | undefined
    await act(async () => { result = await form.now().save() })
    expect(result?.ok).toBe(false)
    expect(onFailure).toHaveBeenCalledTimes(1)
    expect(form.now().message).toBe("The record is not ready to save.")
    expect(server.writes).toEqual([])
  })
})
