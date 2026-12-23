// @vitest-environment jsdom
import React from "react"
import { MemoryRouter } from "react-router-dom"
import { describe, expect, it, vi } from "vitest"
import { EditView } from "../src/views/EditView.js"
import { AdminClientContext } from "../src/hooks/useAdminClient.js"
import { AdminConfigContext } from "../src/hooks/useAdminConfig.js"
import { LocaleContext } from "../src/hooks/useLocale.js"
import type { FieldConfig, ModelConfig } from "../src/config.js"
import type { RecordDraft } from "../src/lib/duplicate-record.js"
import { serializeRecordForApi } from "../src/lib/recordValues.js"
import { act, button, openRecordInfo, isolateEachTest, mount, settle, testClient, testConfig, testField, testModel } from "./support.js"

/**
 * A many-to-many field is stored in a junction table, not in the record. These tests drive the real
 * edit form against a fake PostgREST that records every request, and read what the form shows and
 * what it sends.
 */

type Row = Record<string, string>

/** One side of the junction: the model, and the columns of the junction that name its records. */
interface Scenario {
  owner: ModelConfig
  ownerRow: Row
  ownerId: string
  tagField: FieldConfig
  tags: Row[]
  linked: Row[]
  junction: string
}

interface Request { method: string; url: URL; body: unknown }

interface Fake {
  requests: Request[]
  failJunctionWrites: { on: boolean }
}

const TAGS = [
  { slug: "a", name: "Alpha" },
  { slug: "b", name: "Beta" },
  { slug: "c", name: "Gamma" },
]
const TAG = testModel({ name: "tag", label: "Tag", tableName: "tag", primaryKey: "slug", fields: [testField({ name: "slug" }), testField({ name: "name" })] })

function simple(): Scenario {
  const tagField = testField({
    name: "tags",
    label: "Tags",
    widget: "multirelation",
    options: { target: "tag", cardinality: "manyToMany", junctionTable: "post_tag", localKey: "post_id", foreignKey: "tag_id", displayField: "name" },
  })
  const owner = testModel({ name: "post", label: "Post", tableName: "post", primaryKey: "id", fields: [testField({ name: "id" }), testField({ name: "title", label: "Title" }), tagField] })
  return { owner, ownerRow: { id: "1", title: "Hello" }, ownerId: "1", tagField, tags: TAGS, linked: [{ post_id: "1", tag_id: "a" }, { post_id: "1", tag_id: "b" }], junction: "post_tag" }
}

isolateEachTest()

function fakeServer(scenario: Scenario, fake: Fake): (input: string, init?: RequestInit) => Promise<Response> {
  return async (input, init) => {
    if (input.includes("/studio/session")) return Response.json({ mode: "studio", fields: {}, access: {} })
    if (input.includes("/studio/auth/verify")) return Response.json({ role: "owner", seesDrafts: true, permissions: { read: true, write: true } })
    const url = new URL(input)
    const method = init?.method ?? "GET"
    const body: unknown = typeof init?.body === "string" ? JSON.parse(init.body) : undefined
    fake.requests.push({ method, url, body })
    const table = url.pathname.split("/").at(-1)
    if (table === scenario.junction) {
      if (method !== "GET" && fake.failJunctionWrites.on) {
        return Response.json({ code: "23503", message: "insert or update on table violates foreign key constraint", details: 'Key (tag_id)=(c) is not present in table "tag".' }, { status: 409 })
      }
      if (method === "GET") return Response.json(scenario.linked)
      return method === "DELETE" ? new Response(null, { status: 204 }) : Response.json(body, { status: 201 })
    }
    if (table === scenario.owner.tableName) {
      if (method === "POST") return Response.json([{ id: "9" }], { status: 201 })
      return method === "PATCH" ? new Response(null, { status: 204 }) : Response.json(scenario.ownerRow)
    }
    return Response.json(scenario.tags)
  }
}

/** What a test opens the form with besides the scenario: the record, a draft handed to it, and where it navigates. */
interface OpenWith {
  recordId?: string | null
  draft?: RecordDraft
  onNavigate?: (path: string, draft?: RecordDraft) => void
}

async function open(scenario: Scenario, recordId: string | null = scenario.ownerId, extra: OpenWith = {}): Promise<{ container: HTMLElement; fake: Fake }> {
  const fake: Fake = { requests: [], failJunctionWrites: { on: false } }
  vi.stubGlobal("fetch", fakeServer(scenario, fake))
  const { container } = await mount(
    <MemoryRouter>
      <AdminConfigContext.Provider value={testConfig({ models: [scenario.owner, TAG] })}>
        <AdminClientContext.Provider value={testClient({ url: "http://localhost:8000/studio/proxy", token: "t" })}>
          <LocaleContext.Provider value={{ currentLocale: "en", setLocale: () => {}, locales: [], defaultLocale: "en" }}>
            <EditView model={scenario.owner} {...(recordId !== null && { recordId })} {...(extra.draft !== undefined && { draft: extra.draft })} onNavigate={extra.onNavigate ?? (() => {})} />
          </LocaleContext.Provider>
        </AdminClientContext.Provider>
      </AdminConfigContext.Provider>
    </MemoryRouter>,
  )
  await settle()
  return { container, fake }
}


const writes = (fake: Fake, table: string, method: string): Request[] => fake.requests.filter((r) => r.url.pathname.endsWith(`/${table}`) && r.method === method)

async function removeChip(container: HTMLElement, label: string): Promise<void> {
  const chip = [...container.querySelectorAll("span")].find((s) => s.textContent?.includes(label) && s.querySelector("button[aria-label='Remove']"))
  const remove = chip?.querySelector<HTMLButtonElement>("button[aria-label='Remove']")
  if (!remove) throw new Error(`no chip for ${label}`)
  await act(async () => remove.click())
}

/** The labels of the records picked on the field, in order, apart from the options the open picker lists. */
function chipLabels(container: HTMLElement): string[] {
  return [...container.querySelectorAll("span")].filter((s) => s.querySelector(":scope > button[aria-label='Remove']")).map((s) => s.textContent?.replace(/[A-Z]{2}(?=[A-Z])/, "").trim() ?? "")
}

async function pick(container: HTMLElement, label: string): Promise<void> {
  await act(async () => button(container, "Add…").click())
  await settle()
  const option = [...container.querySelectorAll<HTMLElement>("[role='option']")].find((o) => o.textContent?.includes(label))
  if (!option) throw new Error(`no option ${label}`)
  await act(async () => option.click())
  await settle()
}

async function save(container: HTMLElement): Promise<void> {
  await act(async () => button(container, "Save").click())
  await settle()
}

describe("opening a record with a many-to-many field", () => {
  it("shows the records linked through the junction, by their labels", async () => {
    const { container, fake } = await open(simple())
    const read = writes(fake, "post_tag", "GET")[0]
    expect(read?.url.searchParams.get("post_id")).toBe("eq.1")
    expect(read?.url.searchParams.get("select")).toBe("tag_id")
    expect(container.textContent).toContain("Alpha")
    expect(container.textContent).toContain("Beta")
    expect(container.textContent).not.toContain("None selected")
  })

  it("writes nothing when an untouched record is saved", async () => {
    const { container, fake } = await open(simple())
    await save(container)
    expect(fake.requests.filter((r) => r.method !== "GET")).toEqual([])
  })

  it("reads no links on a new record", async () => {
    const { fake } = await open(simple(), null)
    expect(writes(fake, "post_tag", "GET")).toEqual([])
  })
})

describe("saving changed links", () => {
  it("deletes the removed link and inserts the added one, and leaves the kept one alone", async () => {
    const { container, fake } = await open(simple())
    await removeChip(container, "Alpha")
    await pick(container, "Gamma")
    await save(container)
    const deleted = writes(fake, "post_tag", "DELETE")
    expect(deleted).toHaveLength(1)
    expect(deleted[0]?.url.searchParams.get("or")).toBe('(and(post_id.eq."1",tag_id.eq."a"))')
    expect(writes(fake, "post_tag", "POST").map((r) => r.body)).toEqual([[{ post_id: "1", tag_id: "c" }]])
  })

  it("keeps the field out of the record's own write", async () => {
    const { container, fake } = await open(simple())
    await removeChip(container, "Alpha")
    const title = container.querySelector<HTMLInputElement>("#field-title")
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set
    await act(async () => {
      setter?.call(title, "Renamed")
      title?.dispatchEvent(new Event("input", { bubbles: true }))
    })
    await save(container)
    expect(writes(fake, "post", "PATCH").map((r) => r.body)).toEqual([{ title: "Renamed" }])
  })

  it("sends no record write at all when only the links changed", async () => {
    const { container, fake } = await open(simple())
    await removeChip(container, "Alpha")
    await save(container)
    expect(writes(fake, "post", "PATCH")).toEqual([])
    expect(writes(fake, "post_tag", "DELETE")).toHaveLength(1)
  })

  it("never serialises a many-to-many field into a record write", () => {
    const { owner } = simple()
    expect(serializeRecordForApi(owner, { title: "x", tags: ["a"] })).toEqual({ title: "x" })
  })
})

describe("a junction write that fails after the record saved", () => {
  it("says so on the field and in the banner, stays dirty, and retries only what is missing", async () => {
    const { container, fake } = await open(simple())
    await removeChip(container, "Alpha")
    await pick(container, "Gamma")
    fake.failJunctionWrites.on = true
    await save(container)
    expect(container.textContent).toContain("Tags")
    expect(container.textContent).toContain("did not save")
    expect(container.querySelector("[role='alert']")?.textContent ?? container.textContent).toContain("does not exist")
    // The record is still dirty for that field: Gamma is still picked, Alpha still gone.
    expect(chipLabels(container)).toEqual(["Beta", "Gamma"])

    fake.failJunctionWrites.on = false
    fake.requests.length = 0
    await save(container)
    expect(writes(fake, "post", "PATCH")).toEqual([])
    expect(writes(fake, "post_tag", "POST").map((r) => r.body)).toEqual([[{ post_id: "1", tag_id: "c" }]])
  })

  it("does not repeat a delete that already landed when the insert failed", async () => {
    const { container, fake } = await open(simple())
    await removeChip(container, "Alpha")
    await pick(container, "Gamma")
    // Only inserts fail: the delete goes first and lands.
    const server = fakeServer(simple(), fake)
    vi.stubGlobal("fetch", async (input: string, init?: RequestInit) => {
      if (init?.method === "POST" && input.includes("/post_tag")) {
        fake.requests.push({ method: "POST", url: new URL(input), body: undefined })
        return Response.json({ code: "23503", message: "insert or update on table violates foreign key constraint", details: 'Key (tag_id)=(c) is not present in table "tag".' }, { status: 409 })
      }
      return server(input, init)
    })
    await save(container)
    fake.requests.length = 0
    vi.stubGlobal("fetch", server)
    await save(container)
    expect(writes(fake, "post_tag", "DELETE")).toEqual([])
    expect(writes(fake, "post_tag", "POST")).toHaveLength(1)
  })
})

describe("a new record", () => {
  it("writes the links after the record exists, naming the new record's key", async () => {
    const scenario = simple()
    const { container, fake } = await open(scenario, null)
    await pick(container, "Alpha")
    await act(async () => {
      const title = container.querySelector<HTMLInputElement>("#field-title")
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(title, "Fresh")
      title?.dispatchEvent(new Event("input", { bubbles: true }))
    })
    await save(container)
    const created = writes(fake, "post", "POST")
    expect(created.map((r) => r.body)).toEqual([{ title: "Fresh" }])
    expect(writes(fake, "post_tag", "POST").map((r) => r.body)).toEqual([[{ post_id: "9", tag_id: "a" }]])
  })
})

describe("a new record whose links fail to save", () => {
  it("opens the saved record carrying the links still to save, so a retry does not create a second record", async () => {
    const scenario = simple()
    const opened: Array<{ path: string; draft: RecordDraft | undefined }> = []
    const { container, fake } = await open(scenario, null, { onNavigate: (path, draft) => opened.push({ path, draft }) })
    await pick(container, "Gamma")
    fake.failJunctionWrites.on = true
    await save(container)
    expect(opened).toHaveLength(1)
    expect(opened[0]?.path).toBe("/models/post/9")
    expect(opened[0]?.draft?.values).toEqual({ tags: ["c"] })
    expect(opened[0]?.draft?.fieldErrors["tags"]).toContain("Did not save")
  })

  it("shows those links on the saved record as unsaved, and a save writes the difference from what is stored", async () => {
    const draft: RecordDraft = { values: { tags: ["c"] }, fieldErrors: { tags: "Did not save. Save again to retry." } }
    const { container, fake } = await open(simple(), "1", { draft })
    expect(chipLabels(container)).toEqual(["Gamma"])
    expect(container.textContent).toContain("Did not save. Save again to retry.")
    await save(container)
    expect(writes(fake, "post_tag", "DELETE")).toHaveLength(1)
    expect(writes(fake, "post_tag", "POST").map((r) => r.body)).toEqual([[{ post_id: "1", tag_id: "c" }]])
  })
})

describe("a read only many-to-many field", () => {
  it("offers no way to change the links and writes none", async () => {
    const scenario = simple()
    const locked: FieldConfig = { ...scenario.tagField, readOnly: true }
    const owner = { ...scenario.owner, fields: scenario.owner.fields.map((f) => (f.name === "tags" ? locked : f)) }
    const { container, fake } = await open({ ...scenario, owner })
    await openRecordInfo(container)
    expect(container.textContent).toContain("Alpha")
    expect(container.textContent).toContain("Beta")
    expect([...container.querySelectorAll("button")].some((b) => b.textContent === "Add…" || b.getAttribute("aria-label") === "Remove")).toBe(false)
    await save(container)
    expect(fake.requests.filter((r) => r.method !== "GET")).toEqual([])
  })
})

describe("a side keyed on a composite key", () => {
  it("reads and writes one junction column per key field, on both sides", async () => {
    const field = testField({
      name: "tags",
      label: "Tags",
      widget: "multirelation",
      options: { target: "seat", cardinality: "manyToMany", junctionTable: "member_seat", localKeys: ["org_ref", "member_ref"], foreignKeys: ["seat_org", "seat_no"], displayField: "name" },
    })
    const owner = testModel({
      name: "member",
      label: "Member",
      tableName: "member",
      primaryKey: "org",
      primaryKeyColumns: ["org", "no"],
      primaryKeyTyped: true,
      fields: [testField({ name: "org" }), testField({ name: "no" }), testField({ name: "title" }), field],
    })
    const seat = testModel({ name: "seat", tableName: "seat", primaryKey: "org", primaryKeyColumns: ["org", "no"], fields: [testField({ name: "org" }), testField({ name: "no" }), testField({ name: "name" })] })
    const scenario: Scenario = {
      owner,
      ownerRow: { org: "acme", no: "7", title: "x" },
      ownerId: JSON.stringify(["acme", "7"]),
      tagField: field,
      tags: [{ org: "acme", no: "1", name: "Front" }, { org: "acme", no: "2", name: "Back" }],
      linked: [{ seat_org: "acme", seat_no: "1" }],
      junction: "member_seat",
    }
    const fake: Fake = { requests: [], failJunctionWrites: { on: false } }
    vi.stubGlobal("fetch", fakeServer(scenario, fake))
    const { container } = await mount(
      <MemoryRouter>
        <AdminConfigContext.Provider value={testConfig({ models: [owner, seat] })}>
          <AdminClientContext.Provider value={testClient({ url: "http://localhost:8000/studio/proxy", token: "t" })}>
            <LocaleContext.Provider value={{ currentLocale: "en", setLocale: () => {}, locales: [], defaultLocale: "en" }}>
              <EditView model={owner} recordId={scenario.ownerId} onNavigate={() => {}} />
            </LocaleContext.Provider>
          </AdminClientContext.Provider>
        </AdminConfigContext.Provider>
      </MemoryRouter>,
    )
    await settle()
    const read = writes(fake, "member_seat", "GET")[0]
    expect(read?.url.searchParams.get("org_ref")).toBe("eq.acme")
    expect(read?.url.searchParams.get("member_ref")).toBe("eq.7")
    expect(read?.url.searchParams.get("select")).toBe("seat_org,seat_no")
    expect(container.textContent).toContain("Front")
    await removeChip(container, "Front")
    await pick(container, "Back")
    await save(container)
    const deleted = writes(fake, "member_seat", "DELETE")[0]
    expect(deleted?.url.searchParams.get("or")).toBe('(and(org_ref.eq."acme",member_ref.eq."7",seat_org.eq."acme",seat_no.eq."1"))')
    expect(writes(fake, "member_seat", "POST").map((r) => r.body)).toEqual([[{ org_ref: "acme", member_ref: "7", seat_org: "acme", seat_no: "2" }]])
  })
})
