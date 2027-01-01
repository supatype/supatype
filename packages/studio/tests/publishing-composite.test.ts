import { afterEach, describe, expect, it, vi } from "vitest"
import {
  createDraft,
  createRecord,
  fetchRecordStates,
  fetchVersions,
  publish,
  restoreVersion,
  saveDrafts,
  schedulePublish,
  snapshotLiveRow,
  unpublish,
  unschedulePublish,
  type Outcome,
} from "../src/lib/publishing.js"
import {
  keyObject,
  recordIdOfSnapshot,
  recordRef,
  snapshotColumns,
  whereAnySnapshot,
  whereSnapshot,
} from "../src/lib/record-key.js"
import type { ModelVersionsConfig } from "../src/config.js"
import { testClient, testModel } from "./support.js"

// A model keyed on several fields is published, restored, scheduled and read by every one of them.
// Studio's id for such a record is a JSON array of the values; what goes to the database is a
// `record_key` object named by key field, and its version rows are found by the engine's own
// `recordColumns`. A one-field model still sends `record_id` and reads `record_id`, byte for byte.

const versions = (over: Partial<ModelVersionsConfig> = {}): ModelVersionsConfig => ({
  drafts: true,
  keep: 20,
  versionsTable: "memberships_versions",
  localizedColumns: [],
  ...over,
})

const COMPOSITE = testModel({
  name: "Membership",
  tableName: "memberships",
  primaryKey: "org",
  primaryKeyColumns: ["org", "seat"],
  versions: versions({ recordColumns: ["record_org", "record_seat"] }),
})
const SINGLE = testModel({ name: "Post", tableName: "posts", versions: versions({ versionsTable: "posts_versions" }) })
const ID = JSON.stringify(["acme", "3"])
const KEY = { org: "acme", seat: "3" }

interface Sent {
  path: string
  query: string
  body: unknown
}

/** A client whose requests are recorded, answering each with `answer`. */
function recording(sent: Sent[], answer: (path: string) => unknown = () => []): ReturnType<typeof testClient> {
  vi.stubGlobal("fetch", async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(String(input))
    const body: unknown = typeof init?.body === "string" ? JSON.parse(init.body) : null
    sent.push({ path: url.pathname, query: decodeURIComponent(url.search.replaceAll("+", " ")), body })
    return Response.json(answer(url.pathname))
  })
  return testClient({ url: "http://localhost:8000" })
}

afterEach(() => {
  vi.unstubAllGlobals()
})

describe("naming a record to the publishing functions", () => {
  it("builds the key object from the id and the model's key fields, in declared order", () => {
    expect(keyObject(COMPOSITE, ID)).toEqual(KEY)
    expect(Object.keys(keyObject(COMPOSITE, ID) ?? {})).toEqual(["org", "seat"])
    expect(recordRef(COMPOSITE, ID)).toEqual({ record_key: KEY })
  })

  it("names a one-field record by its id, as it always was", () => {
    expect(keyObject(SINGLE, "p1")).toBeNull()
    expect(recordRef(SINGLE, "p1")).toEqual({ record_id: "p1" })
  })

  it("names no record for an id that does not fit the key", () => {
    expect(keyObject(COMPOSITE, "acme")).toBeNull()
    expect(keyObject(COMPOSITE, JSON.stringify(["acme"]))).toBeNull()
    expect(keyObject(COMPOSITE, "")).toBeNull()
    expect(recordRef(COMPOSITE, "acme")).toBeNull()
  })
})

describe("every publishing call on a composite model", () => {
  const calls: Array<[string, (sent: Sent[]) => Promise<Outcome>, Record<string, unknown>]> = [
    ["create_draft", (s) => createDraft(recording(s), COMPOSITE, ID, { role: "x" }), { data: { role: "x" } }],
    ["create_draft", (s) => snapshotLiveRow(recording(s), COMPOSITE, ID), { data: {} }],
    ["publish", (s) => publish(recording(s), COMPOSITE, ID, { version: 2, locales: ["en"] }), { version: 2, locales: ["en"] }],
    ["unpublish", (s) => unpublish(recording(s), COMPOSITE, ID, ["en"]), { locales: ["en"] }],
    ["restore_version", (s) => restoreVersion(recording(s), COMPOSITE, ID, 4), { version: 4 }],
    [
      "schedule_publish",
      (s) => schedulePublish(recording(s), COMPOSITE, ID, new Date("2026-12-25T09:00:00Z"), { version: 2 }),
      { at: "2026-12-25T09:00:00.000Z", version: 2 },
    ],
    ["unschedule_publish", (s) => unschedulePublish(recording(s), COMPOSITE, ID, { version: 2 }), { version: 2 }],
  ]

  it.each(calls)("sends record_key, and no record_id, to %s", async (fn, run, extra) => {
    const sent: Sent[] = []
    const result = await run(sent)
    expect(result.error).toBeNull()
    expect(sent).toEqual([{ path: `/rest/v1/rpc/${fn}`, query: "", body: { model_table: "memberships", record_key: KEY, ...extra } }])
  })

  it("sends nothing, and says why, when the id does not fit the key", async () => {
    const sent: Sent[] = []
    const client = recording(sent)
    const results = [
      await publish(client, COMPOSITE, "acme"),
      await unpublish(client, COMPOSITE, "acme"),
      await restoreVersion(client, COMPOSITE, "acme", 1),
      await createDraft(client, COMPOSITE, "acme", {}),
      await schedulePublish(client, COMPOSITE, "acme", new Date()),
      await unschedulePublish(client, COMPOSITE, "acme"),
    ]
    expect(results.map((r) => r.error)).toEqual(Array(6).fill({ message: "This record's id does not fit the key of Membership" }))
    expect(sent).toEqual([])
  })

  it("still sends record_id for a model with a one-field key", async () => {
    const sent: Sent[] = []
    await publish(recording(sent), SINGLE, "p1", { version: 2 })
    expect(sent[0]?.body).toEqual({ model_table: "posts", record_id: "p1", version: 2 })
  })
})

describe("saving drafts of several records of a composite model", () => {
  it("sends each record as a key object", async () => {
    const sent: Sent[] = []
    const other = JSON.stringify(["beta", "1"])
    const { error } = await saveDrafts(recording(sent), COMPOSITE, { recordIds: [ID, other], data: { role: "x" }, publish: false })
    expect(error).toBeNull()
    expect(sent[0]?.body).toEqual({
      model_table: "memberships",
      record_ids: [KEY, { org: "beta", seat: "1" }],
      data: { role: "x" },
      publish: false,
    })
  })

  it("sends none of them when one id does not fit the key", async () => {
    const sent: Sent[] = []
    const { error } = await saveDrafts(recording(sent), COMPOSITE, { recordIds: [ID, "acme"], data: {}, publish: true })
    expect(error?.message).toBe("This record's id does not fit the key of Membership")
    expect(sent).toEqual([])
  })

  it("sends a one-field model's ids as text, as it always did", async () => {
    const sent: Sent[] = []
    await saveDrafts(recording(sent), SINGLE, { recordIds: ["a", "b"], data: {}, publish: false })
    expect(sent[0]?.body).toMatchObject({ record_ids: ["a", "b"] })
  })
})

describe("creating a record of a composite model with drafts", () => {
  it("opens the record by the record_key create_record answered", async () => {
    const sent: Sent[] = []
    const created = await createRecord(recording(sent, () => ({ record_key: { org: "acme", seat: 3 }, version: 1 })), COMPOSITE, { org: "acme" })
    expect(created).toEqual({ id: JSON.stringify(["acme", "3"]), error: null })
  })

  it("refuses an answer that names only part of the key", async () => {
    const sent: Sent[] = []
    const created = await createRecord(recording(sent, () => ({ record_key: { org: "acme" }, version: 1 })), COMPOSITE, {})
    expect(created).toEqual({ id: null, error: { message: "No data returned" } })
  })

  it("refuses an answer that names a composite record by record_id", async () => {
    const created = await createRecord(recording([], () => ({ record_id: "acme", version: 1 })), COMPOSITE, {})
    expect(created.id).toBeNull()
  })
})

describe("finding a composite record's version rows", () => {
  it("reads them by every record column, never by record_id", async () => {
    const sent: Sent[] = []
    await fetchVersions(recording(sent), COMPOSITE, ID)
    expect(sent[0]?.path).toBe("/rest/v1/memberships_versions")
    expect(sent[0]?.query).toContain("record_org=eq.acme")
    expect(sent[0]?.query).toContain("record_seat=eq.3")
    expect(sent[0]?.query).not.toContain("record_id")
  })

  it("reads a one-field model's by record_id, as it always did", async () => {
    const sent: Sent[] = []
    await fetchVersions(recording(sent), SINGLE, "p1")
    expect(sent[0]?.query).toContain("record_id=eq.p1")
  })

  it("matches nothing for an id that does not fit, and nothing when the engine named no record columns", async () => {
    const sent: Sent[] = []
    const client = recording(sent)
    await fetchVersions(client, COMPOSITE, "acme")
    await fetchVersions(client, { ...COMPOSITE, versions: versions() }, ID)
    expect(sent.map((s) => s.query.includes("record_org=is.null") || s.query.includes("record_id=is.null"))).toEqual([true, true])
  })

  it("reads a list's states and contents by every record column, and keys each row by all of them", async () => {
    const sent: Sent[] = []
    const LIVE = "2026-12-01T09:00:00Z"
    const client = recording(sent, () => [
      { record_org: "acme", record_seat: 3, version: 2, published_locales: {}, scheduled_locales: {}, data: { role: "b" } },
      { record_org: "acme", record_seat: 3, version: 1, published_locales: { "*": LIVE }, scheduled_locales: {}, data: { role: "a" } },
    ])
    const states = await fetchRecordStates(client, COMPOSITE, [{ org: "acme", seat: 3 }, { org: "acme", seat: 4 }], ["*"])
    expect(sent[0]?.query).toContain("select=record_org, record_seat, version, published_locales, scheduled_locales")
    expect(sent[0]?.query).toContain('or=(and(record_org.eq."acme",record_seat.eq."3"),and(record_org.eq."acme",record_seat.eq."4"))')
    expect(states.get(JSON.stringify(["acme", "3"]))).toBe("pending")
    // Seat 4 has no version rows, so it is read from its live row, which says nothing withholds it.
    expect(states.get(JSON.stringify(["acme", "4"]))).toBe("live")
  })
})

describe("the snapshot columns", () => {
  it("are record_id for a one-field key and the engine's list for a composite one", () => {
    expect(snapshotColumns(SINGLE)).toEqual(["record_id"])
    expect(snapshotColumns(COMPOSITE)).toEqual(["record_org", "record_seat"])
  })

  it("are none when a composite model's list is missing or the wrong length", () => {
    expect(snapshotColumns({ ...COMPOSITE, versions: versions() })).toEqual([])
    expect(snapshotColumns({ ...COMPOSITE, versions: versions({ recordColumns: ["record_org"] }) })).toEqual([])
  })

  it("give back the record id a version row names, whole or not at all", () => {
    expect(recordIdOfSnapshot(COMPOSITE, { record_org: "acme", record_seat: 3 })).toBe(ID)
    expect(recordIdOfSnapshot(COMPOSITE, { record_org: "acme" })).toBe("")
    expect(recordIdOfSnapshot(SINGLE, { record_id: "p1" })).toBe("p1")
  })

  it("filter a query on every column, and on none when nothing names a record", () => {
    const calls: string[] = []
    const q = {
      eq: (c: string, v: unknown) => (calls.push(`eq ${c} ${String(v)}`), q),
      in: (c: string, v: unknown[]) => (calls.push(`in ${c} ${v.join("|")}`), q),
      or: (f: string) => (calls.push(`or ${f}`), q),
      is: (c: string, v: null | boolean) => (calls.push(`is ${c} ${String(v)}`), q),
    }
    whereSnapshot(q, COMPOSITE, ID)
    whereAnySnapshot(q, COMPOSITE, [ID, JSON.stringify(["b,c", "1"])])
    whereAnySnapshot(q, SINGLE, ["a", "b"])
    whereSnapshot(q, COMPOSITE, "acme")
    expect(calls).toEqual([
      "eq record_org acme",
      "eq record_seat 3",
      'or and(record_org.eq."acme",record_seat.eq."3"),and(record_org.eq."b,c",record_seat.eq."1")',
      "in record_id a|b",
      "is record_org null",
    ])
  })
})
