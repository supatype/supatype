import { randomUUID } from "node:crypto"
import pg from "pg"
import { registerFieldKinds } from "@supatype/client"
import { afterAll, describe, expect, it } from "vitest"
import {
  createDatabaseClient,
  TransactionFailedError,
  TransactionRollbackError,
  TransactionTimeoutError,
} from "../src/index.js"
import { DB_URL, HAS_DB, newUser, withAdmin } from "./helpers.js"

interface Tables {
  public: {
    Tables: {
      notes: { Row: { id: string; owner: string; body: string }; Insert: { owner: string; body: string }; Update: { body?: string }; Relationships: [] }
      accounts: {
        Row: { id: string; owner: string; balance: bigint }
        Insert: { id: string; owner: string; balance: bigint }
        Update: { balance?: bigint }
        Relationships: []
      }
    }
  }
}

// What the generated client.ts registers: balance is a bigint, read exactly.
registerFieldKinds({ version: 1, tables: { accounts: { balance: "bigint" } } })

/** The bodies of the notes `owner` really has, read past every rule. */
function storedNotes(owner: string): Promise<string[]> {
  return withAdmin(async (client) => {
    const res = await client.query<{ body: string }>("SELECT body FROM notes WHERE owner = $1 ORDER BY id", [owner])
    return res.rows.map((row) => row.body)
  })
}

describe.skipIf(!HAS_DB)("transaction()", () => {
  // One connection, so every test also proves the connection comes back from a transaction usable.
  const pool = new pg.Pool({ connectionString: DB_URL, max: 1 })
  const db = createDatabaseClient<Tables>({ pool })
  afterAll(() => pool.end())

  it("keeps every write when every write succeeds", async () => {
    const owner = newUser()
    await db.transaction(async (tx) => {
      await tx.from("notes").insert({ owner, body: "one" })
      await tx.from("notes").insert({ owner, body: "two" })
    })
    expect(await storedNotes(owner)).toEqual(["one", "two"])
  })

  it("rolls back the writes before a failed write, and rejects with that write's error", async () => {
    const owner = newUser()
    const run = db.transaction(async (tx) => {
      const first = await tx.from("notes").insert({ owner, body: "kept only if all succeed" })
      expect(first.error).toBeNull()
      // A negative balance breaks the table's check, so this write fails.
      const second = await tx.from("accounts").insert({ id: randomUUID(), owner, balance: -1n })
      expect(second.error?.code).toBe("23514")
    })
    await expect(run).rejects.toBeInstanceOf(TransactionFailedError)
    await expect(run).rejects.toMatchObject({ code: "23514" })
    expect(await storedNotes(owner)).toEqual([])
  })

  it("does not send a statement after one failed", async () => {
    const owner = newUser()
    const later = db.transaction(async (tx) => {
      await tx.from("accounts").insert({ id: randomUUID(), owner, balance: -1n })
      return tx.from("notes").insert({ owner, body: "after the failure" })
    })
    await expect(later).rejects.toBeInstanceOf(TransactionFailedError)
    expect(await storedNotes(owner)).toEqual([])
  })

  it("rolls back when the callback throws, and rejects with what it threw", async () => {
    const owner = newUser()
    const thrown = new Error("changed my mind")
    const run = db.transaction(async (tx) => {
      await tx.from("notes").insert({ owner, body: "undone" })
      throw thrown
    })
    await expect(run).rejects.toBe(thrown)
    expect(await storedNotes(owner)).toEqual([])
  })

  it("rolls back everything on tx.rollback()", async () => {
    const owner = newUser()
    const run = db.transaction(async (tx) => {
      await tx.from("notes").insert({ owner, body: "undone" })
      tx.rollback()
    })
    await expect(run).rejects.toBeInstanceOf(TransactionRollbackError)
    expect(await storedNotes(owner)).toEqual([])
  })

  it("rolls back a failed nested transaction alone, and keeps the outer one's writes", async () => {
    const owner = newUser()
    await db.transaction(async (tx) => {
      await tx.from("notes").insert({ owner, body: "outer" })
      const inner = tx.transaction(async (savepoint) => {
        await savepoint.from("notes").insert({ owner, body: "inner" })
        await savepoint.from("accounts").insert({ id: randomUUID(), owner, balance: -1n })
      })
      await expect(inner).rejects.toBeInstanceOf(TransactionFailedError)
      await tx.from("notes").insert({ owner, body: "after" })
    })
    expect(await storedNotes(owner)).toEqual(["outer", "after"])
  })

  it("rolls back a transaction that runs past its timeout, and the connection works after", async () => {
    const owner = newUser()
    const run = db.transaction(
      async (tx) => {
        await tx.from("notes").insert({ owner, body: "too slow" })
        await tx.sql("SELECT pg_sleep(5)")
      },
      { timeoutMs: 300 },
    )
    await expect(run).rejects.toBeInstanceOf(TransactionTimeoutError)
    expect(await storedNotes(owner)).toEqual([])
    const { data } = await db.from("notes").select("body").eq("owner", owner)
    expect(data).toEqual([])
  })

  it("undoes a single() write that matched several rows, as PostgREST does", async () => {
    const owner = newUser()
    await db.from("notes").insert([{ owner, body: "a" }, { owner, body: "b" }])
    const { error } = await db.from("notes").update({ body: "changed" }).eq("owner", owner).select().single()
    expect(error?.code).toBe("PGRST116")
    expect(await storedNotes(owner)).toEqual(["a", "b"])
  })

  it("keeps a bigint exact on the way in and out", async () => {
    const owner = newUser()
    const id = randomUUID()
    const { data } = await db.from("accounts").insert({ id, owner, balance: 9007199254740993n }).select("balance").single()
    expect(data?.balance).toBe(9007199254740993n)
  })
})
