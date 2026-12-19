/**
 * Writes to a model that keeps drafts go through the same publishing functions the API client
 * calls, so each one leaves a version behind and the live row changes only by publishing.
 *
 * Runs against `SUPATYPE_SERVER_TEST_DRAFTS_URL`, a database the drafts fixture project in
 * `tests/drafts-project` was pushed into (`scripts/ci-server-db.sh` does it). Skips otherwise.
 */
import pg from "pg"
import { forgetRegisteredDraftModels, registerDraftModels } from "@supatype/client"
import { afterAll, beforeAll, describe, expect, it } from "vitest"
import { createDatabaseClient } from "../src/index.js"
import { ANON_KEY, API_URL, fakeAuthServer, newUser, userToken } from "./helpers.js"

const DRAFTS_URL = process.env["SUPATYPE_SERVER_TEST_DRAFTS_URL"] ?? ""

interface Article {
  id: string
  title: string
  owner_id: string
}

describe.skipIf(DRAFTS_URL === "")("writes to a model that keeps drafts", () => {
  const pool = new pg.Pool({ connectionString: DRAFTS_URL })
  const db = createDatabaseClient({ pool, url: API_URL, anonKey: ANON_KEY, fetch: fakeAuthServer().fetch })

  /** What is really stored for `id`: the live title, and each version's status and title. */
  async function stored(id: string): Promise<{ live: string | null; versions: string[] }> {
    const live = await pool.query<{ title: string }>("SELECT title FROM article WHERE id = $1", [id])
    const versions = await pool.query<{ entry: string }>(
      "SELECT status || ':' || (data ->> 'title') AS entry FROM article_versions WHERE record_id = $1 ORDER BY version",
      [id],
    )
    return { live: live.rows[0]?.title ?? null, versions: versions.rows.map((row) => row.entry) }
  }

  /** A new article by `owner`, created as `owner`, and its id. */
  async function created(owner: string, title: string): Promise<string> {
    return db.asUser(userToken(owner)).transaction(async (tx) => {
      const { data, error } = await tx.from("article").insert({ title, owner_id: owner }).select<Article>("*").single()
      if (error !== null || data === null) throw error ?? new Error("the insert answered no row")
      return data.id
    })
  }

  beforeAll(() => {
    registerDraftModels({ version: 1, tables: { article: { primaryKey: "id" } } })
  })
  afterAll(async () => {
    forgetRegisteredDraftModels()
    await pool.end()
  })

  it("creates a record as its first draft, version 1, and answers the draft", async () => {
    const owner = newUser()
    const id = await created(owner, "first")
    expect((await stored(id)).versions).toEqual(["draft:first"])
  })

  it("creates several records in one call, answered in the order they were sent", async () => {
    const owner = newUser()
    const titles = await db.asUser(userToken(owner)).transaction(async (tx) => {
      const rows = ["one", "two", "three"].map((title) => ({ title, owner_id: owner }))
      const { data, error } = await tx.from("article").insert(rows).select("title")
      if (error !== null || data === null) throw error ?? new Error("the insert answered no row")
      return data
    })
    expect(titles).toEqual([{ title: "one" }, { title: "two" }, { title: "three" }])
  })

  it("saves an update as a new draft, leaving the live row to publishing", async () => {
    const owner = newUser()
    const id = await created(owner, "before")
    const liveBefore = (await stored(id)).live
    const { data, error } = await db.asUser(userToken(owner)).transaction((tx) => tx.from("article").update({ title: "after" }).eq("id", id).select("title"))
    expect(error).toBeNull()
    expect(data).toEqual([{ title: "after" }])
    const after = await stored(id)
    expect(after.live).toBe(liveBefore)
    expect(after.versions).toEqual(["draft:before", "draft:after"])
  })

  it("rolls the drafts back with the transaction when a later write fails", async () => {
    const owner = newUser()
    const id = await created(owner, "kept")
    const failing = db.asUser(userToken(owner)).transaction(async (tx) => {
      await tx.from("article").update({ title: "undone" }).eq("id", id)
      const { error } = await tx.from("article").insert({ title: "also undone", owner_id: "not a uuid" })
      return error
    })
    await expect(failing).rejects.toThrow()
    expect((await stored(id)).versions).toEqual(["draft:kept"])
  })

  it("saves no draft of another user's record", async () => {
    const id = await created(newUser(), "theirs")
    const { data, error } = await db
      .asUser(userToken(newUser()))
      .transaction((tx) => tx.from("article").update({ title: "mine now" }).eq("id", id).select())
    expect(error).toBeNull()
    expect(data).toEqual([])
    expect((await stored(id)).versions).toEqual(["draft:theirs"])
  })

  it("refuses an upsert, which cannot say whether it creates a record or drafts one", async () => {
    const owner = newUser()
    const { error } = await db.asUser(userToken(owner)).transaction((tx) => tx.from("article").upsert({ title: "x", owner_id: owner }))
    expect(error?.code).toBe("drafts_not_supported")
  })
})
