import pg from "pg"
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest"
import { createDatabaseClient, InvalidUserTokenError, TransactionFailedError } from "../src/index.js"
import { ANON_KEY, API_URL, DB_URL, HAS_DB, fakeAuthServer, newUser, signToken, userToken, withAdmin } from "./helpers.js"

interface Tables {
  public: {
    Tables: {
      notes: { Row: { id: number; owner: string; body: string }; Insert: { owner: string; body: string }; Update: { body?: string }; Relationships: [] }
    }
  }
}

describe.skipIf(!HAS_DB)("asUser()", () => {
  // One connection, so a later test also proves the user's identity did not stay on it.
  const pool = new pg.Pool({ connectionString: DB_URL, max: 1 })
  const auth = fakeAuthServer()
  const db = createDatabaseClient<Tables>({ pool, url: API_URL, anonKey: ANON_KEY, fetch: auth.fetch })
  const ann = newUser()
  const bo = newUser()
  let bosNote = 0

  beforeAll(async () => {
    bosNote = await withAdmin(async (client) => {
      await client.query("INSERT INTO notes (owner, body) VALUES ($1, 'ann''s')", [ann])
      const res = await client.query<{ id: string }>("INSERT INTO notes (owner, body) VALUES ($1, 'bo''s') RETURNING id", [bo])
      return Number(res.rows[0]?.id)
    })
  })
  afterAll(() => pool.end())

  it("reads only the rows the user's rules let them see", async () => {
    const bodies = await db.asUser(userToken(ann)).transaction(async (tx) => {
      const { data, error } = await tx.from("notes").select("body").in("owner", [ann, bo])
      expect(error).toBeNull()
      return data?.map((row) => row.body)
    })
    expect(bodies).toEqual(["ann's"])
  })

  it("is refused another user's row: reading, changing and deleting it all match nothing", async () => {
    const outcome = await db.asUser(userToken(ann)).transaction(async (tx) => {
      const read = await tx.from("notes").select("body").eq("id", bosNote)
      const changed = await tx.from("notes").update({ body: "taken" }).eq("id", bosNote).select()
      const deleted = await tx.from("notes").delete().eq("id", bosNote).select()
      return { read: read.data, changed: changed.data, deleted: deleted.data }
    })
    expect(outcome).toEqual({ read: [], changed: [], deleted: [] })
    const stored = await withAdmin((client) => client.query<{ body: string }>("SELECT body FROM notes WHERE id = $1", [bosNote]))
    expect(stored.rows).toEqual([{ body: "bo's" }])
  })

  it("is refused a write that would give another user a row, and the transaction rolls back", async () => {
    const run = db.asUser(userToken(ann)).transaction(async (tx) => {
      await tx.from("notes").insert({ owner: ann, body: "mine" })
      const { error } = await tx.from("notes").insert({ owner: bo, body: "planted" })
      expect(error?.code).toBe("42501")
      expect(error?.status).toBe(403)
    })
    await expect(run).rejects.toBeInstanceOf(TransactionFailedError)
    const stored = await withAdmin((client) => client.query("SELECT 1 FROM notes WHERE body IN ('mine', 'planted')"))
    expect(stored.rowCount).toBe(0)
  })

  it("refuses a forged token before any SQL runs", async () => {
    const connect = vi.spyOn(pool, "connect")
    const forged = signToken({ sub: bo, role: "authenticated" }, "not-the-project-secret-0123456789abcdef")
    const run = db.asUser(forged).transaction(() => Promise.resolve("ran"))
    await expect(run).rejects.toBeInstanceOf(InvalidUserTokenError)
    expect(connect).not.toHaveBeenCalled()
    connect.mockRestore()
  })

  it("refuses a token for a role other than a signed-in user's", async () => {
    const run = db.asUser(signToken({ sub: ann, role: "service_role" })).transaction(() => Promise.resolve("ran"))
    await expect(run).rejects.toMatchObject({ code: "invalid_user_token", status: 403 })
  })

  it("hands the connection back as the connection's own role", async () => {
    await db.asUser(userToken(ann)).transaction((tx) => tx.from("notes").select("id"))
    const who = await db.transaction((tx) =>
      tx.sql<{ role: string; claims: string | null }>("SELECT current_user AS role, current_setting('request.jwt.claims', true) AS claims"),
    )
    expect(who.data).toEqual([{ role: "postgres", claims: "" }])
  })
})
