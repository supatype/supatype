// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest"
import { publishWaiting, publishWaitingChange } from "../src/lib/publish-waiting.js"
import { readWaitingChanges, WAITING_LIMIT, type WaitingChange } from "../src/lib/waiting-changes.js"
import { AT, CLIENT, draftModel, ENGLISH, live, PAGE, serveVersions, version, type Row } from "./support-waiting.js"

afterEach(() => { vi.unstubAllGlobals() })

const POST = draftModel()
const read = async (rows: Row[], model = POST, language = ENGLISH) => {
  const sent = serveVersions({ tables: { posts_versions: rows } })
  return { ...(await readWaitingChanges(CLIENT, [model], language)), sent }
}
const brief = (entries: WaitingChange[]) => entries.map((e) => [e.recordId, e.version, e.kind])

describe("what is waiting", () => {
  it("tells an edit to something live from a record with nothing live", async () => {
    const { entries } = await read([version("edited", 2), live("edited", 1), version("fresh", 1)])
    expect(brief(entries)).toEqual([["edited", 2, "edit"], ["fresh", 1, "new"]])
    expect(entries[0]).toMatchObject({ title: "edited v2", savedAt: "2026-10-12T10:00:00Z" })
    expect(entries[0]?.locales).toBeUndefined()
  })

  it("counts only a record's newest version, so a superseded draft is not waiting", async () => {
    const { entries } = await read([live("done", 3), version("done", 2), version("done", 1)])
    expect(entries).toEqual([])
  })

  it("does not count a discarded edit, which says what is live", async () => {
    const same = { data: { title: "same" } }
    const { entries } = await read([version("undone", 3, same), version("undone", 2), live("undone", 1, same)])
    expect(entries).toEqual([])
  })

  it("leaves out an edit with a time already set on it", async () => {
    const timed = { scheduled_locales: { "*": "2030-01-01T00:00:00Z" } }
    const { entries, sent } = await read([version("later", 2, timed), live("later", 1), version("new-later", 1, timed)])
    expect(entries).toEqual([])
    // Nothing to compare, so no content is asked for.
    expect(sent.reads).toHaveLength(1)
  })

  it("reads content only for the records that may be waiting, never with the list of versions", async () => {
    const { sent } = await read([live("done", 1), version("open", 1)])
    const selects = sent.reads.map((url) => url.searchParams.get("select"))
    expect(selects).toEqual(["record_id,version,created_at,published_locales,scheduled_locales", "record_id,version,data"])
    expect(sent.reads[0]?.searchParams.get("limit")).toBe(String(WAITING_LIMIT))
    expect(sent.reads[1]?.searchParams.get("or")).toBe("(and(record_id.eq.\"open\",version.eq.1))")
  })

  it("names a record keyed on two fields by both", async () => {
    const seat = draftModel({
      primaryKey: "org",
      primaryKeyColumns: ["org", "seat"],
      listColumns: ["title"],
      versions: { drafts: true, keep: 20, versionsTable: "posts_versions", localizedColumns: [], recordColumns: ["record_org", "record_seat"] },
    })
    const row = (n: number, over: Row = {}): Row => ({ ...version("", n, over), record_org: "acme", record_seat: 3 })
    const { entries } = await read([row(2), row(1, { published_locales: { "*": AT } })], seat)
    expect(brief(entries)).toEqual([["[\"acme\",\"3\"]", 2, "edit"]])
  })

  it("says the list may not be complete at the limit, and still finds what is live beyond it", async () => {
    const newer = [version("old", 2), ...Array.from({ length: WAITING_LIMIT - 1 }, (_, i) => live(`r${String(i)}`, 1))]
    const { entries, incomplete } = await read([...newer, live("old", 1)])
    expect(incomplete).toBe(true)
    expect(brief(entries)).toEqual([["old", 2, "edit"]])
  })

  it("skips a model that cannot be read, and fails only when none can", async () => {
    serveVersions({ tables: { posts_versions: [version("a", 1)] } })
    expect((await readWaitingChanges(CLIENT, [PAGE, POST], ENGLISH)).entries).toHaveLength(1)
    serveVersions({ tables: {} })
    await expect(readWaitingChanges(CLIENT, [PAGE, POST], ENGLISH)).rejects.toThrow("permission denied")
  })
})

describe("what is waiting, per language", () => {
  const model = draftModel({
    fields: [{ name: "title", label: "Title", widget: "text", required: false, localized: true }],
    versions: { drafts: true, keep: 20, versionsTable: "posts_versions", localizedColumns: ["title"] },
  })
  const both = { codes: ["en", "fr"], current: "en", default: "en" }
  const said = (title: Row): Row => ({ data: { title } })

  it("publishes the languages with something to put out, not the ones with nothing written", async () => {
    const { entries } = await read([
      version("english", 1, said({ en: "Hello" })),
      version("both", 2, said({ en: "Hi", fr: "Salut" })),
      live("both", 1, { ...said({ en: "Hello", fr: "Salut" }), published_locales: { en: AT, fr: AT } }),
    ], model, both)
    expect(entries.map((e) => [e.recordId, e.kind, e.locales])).toEqual([["both", "edit", ["en", "fr"]], ["english", "new", ["en"]]])
  })

  it("leaves a language that has a time on it to its time", async () => {
    const { entries } = await read([version("a", 1, { ...said({ en: "Hello", fr: "Salut" }), scheduled_locales: { fr: "2030-01-01T00:00:00Z" } })], model, both)
    expect(entries.map((e) => e.locales)).toEqual([["en"]])
  })

  it("finds nothing where the only unpublished language has nothing written", async () => {
    const { entries } = await read([live("a", 1, { ...said({ en: "Hello" }), published_locales: { en: AT } })], model, both)
    expect(entries).toEqual([])
  })
})

const listed = (recordId: string, n = 2): WaitingChange => ({ model: POST, recordId, title: recordId, version: n, savedAt: AT, kind: "edit" })

async function publishAll(entries: WaitingChange[]): Promise<Record<string, string | null>> {
  const outcome: Record<string, string | null> = {}
  await publishWaiting(CLIENT, entries, (entry, refused) => { outcome[entry.recordId] = refused })
  return outcome
}

describe("publishing what was listed", () => {
  it("sends the listed version, not whatever is newest by then", async () => {
    const sent = serveVersions({ tables: { posts_versions: [version("a", 3), version("a", 2)] } })
    expect(await publishWaitingChange(CLIENT, listed("a"))).toBeNull()
    expect(sent.publishes).toEqual([{ model_table: "posts", record_id: "a", version: 2 }])
  })

  it("names the languages of a localized entry", async () => {
    const sent = serveVersions({ tables: { posts_versions: [] } })
    await publishWaitingChange(CLIENT, { ...listed("a"), locales: ["fr"] })
    expect(sent.publishes[0]?.["locales"]).toEqual(["fr"])
  })

  it("will not put an older save back over a newer one published since", async () => {
    const sent = serveVersions({ tables: { posts_versions: [live("a", 3), version("a", 2)] } })
    expect(await publishWaitingChange(CLIENT, listed("a"))).toBe("A newer save of this is already on your site.")
    expect(sent.publishes).toEqual([])
  })

  it("carries on past a refusal, four at a time", async () => {
    const sent = serveVersions({ tables: { posts_versions: [] }, refusals: { b: "permission denied for table posts" } })
    const outcome = await publishAll(["a", "b", "c", "d", "e", "f"].map((id) => listed(id)))
    expect(Object.keys(outcome).filter((id) => outcome[id] === null).sort()).toEqual(["a", "c", "d", "e", "f"])
    expect(outcome["b"]).toBe("You do not have permission to make this change.")
    expect(sent.publishes).toHaveLength(6)
    expect(sent.peak).toBe(4)
  })

  it("counts a version that is already live as published", async () => {
    serveVersions({ tables: { posts_versions: [] }, refusals: { a: "version 2 of a in posts is already live for *" } })
    expect(await publishAll([listed("a")])).toEqual({ a: null })
  })
})
