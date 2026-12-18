/**
 * The server client answers as the API does: the same rows, value for value, and the same errors.
 *
 * Each case runs once through `@supatype/client` against PostgREST and once through the server
 * client against the same database, and the two results must be deep-equal. Needs
 * `SUPATYPE_SERVER_TEST_POSTGREST_URL` as well as the database. Skips otherwise.
 */
import pg from "pg"
import { createClient, registerFieldKinds, type QueryResult } from "@supatype/client"
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest"
import { createDatabaseClient } from "../src/index.js"
import { DB_URL, HAS_DB, POSTGREST_URL, signToken, withAdmin } from "./helpers.js"

const REST_ORIGIN = "http://rest.test"

registerFieldKinds({ version: 1, tables: { kinds: { big: "bigint", num: "numeric", bigs: "bigint[]", nums: "numeric[]" } } })

/** What a case needs of a filter chain. The browser client's builders and the server client's both have it. */
interface Chain<TSelf> extends PromiseLike<QueryResult<unknown>> {
  eq(column: string, value: unknown): TSelf
  in(column: string, values: unknown[]): TSelf
  like(column: string, pattern: string): TSelf
  not(column: string, op: string, value: unknown): TSelf
  or(filters: string): TSelf
  gte(column: string, value: unknown): TSelf
}

interface Read extends Chain<Read> {
  order(column: string, opts?: { ascending?: boolean; nullsFirst?: boolean }): Read
  range(from: number, to: number): Read
  single(): PromiseLike<QueryResult<unknown>>
}

interface Write extends Chain<Write> {
  select(columns?: string): Write & { single(): PromiseLike<QueryResult<unknown>> }
}

/** What a case needs of a client: `from()`, reading and writing any table. */
interface Client {
  from(table: string): {
    select(columns: string, options?: { count?: "exact" }): Read
    insert(rows: Record<string, unknown> | Record<string, unknown>[]): Write
    update(values: Record<string, unknown>): Write
    upsert(rows: Record<string, unknown>, options: { onConflict: string }): Write
    delete(): Write
  }
}

/** What two answers must agree on: the data, and the error's code and status. */
function outcome<T>(result: QueryResult<T>): { data: T | null; code: string | null; status: number | null; count: number | null } {
  return { data: result.data, code: result.error?.code ?? null, status: result.error?.status ?? null, count: result.count }
}

const FULL_ROW = `
  INSERT INTO kinds (label, big, num, ts, plain_ts, day, span, bytes, doc, plain_json, bigs, nums, stamps, uid, flag, ratio, small, words, addr)
  VALUES ('full', 9007199254740993, 1.10, '2026-11-23T12:19:24.123456+00', '2026-11-23 12:19:24.5', '2026-11-23',
          '1 day 02:03:04', '\\xdeadbeef', '{"a": {"b": 1}, "n": 12345678901234567890}', '{"b": "text"}',
          '{9007199254740993, 1}', '{1.10, 2.500}', '{2026-11-23T12:19:24.123456+00}', 'b0e7c7a2-3c4e-4b8e-9a5e-0d2b5f0e9c11',
          true, 0.1, 7, '{a,"b c",null}', '10.0.0.1/24')`

describe.skipIf(!HAS_DB || POSTGREST_URL === "")("parity with the API", () => {
  const rest = createClient({ url: REST_ORIGIN, anonKey: signToken({ role: "anon" }) })
  // A pool rather than a URL: vitest collects a skipped suite too, and with no database set an empty URL would throw.
  const pool = new pg.Pool({ connectionString: DB_URL })
  const db = createDatabaseClient({ pool })

  beforeAll(async () => {
    const realFetch = globalThis.fetch
    vi.stubGlobal("fetch", (input: string | URL | Request, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url
      return realFetch(url.replace(`${REST_ORIGIN}/rest/v1`, POSTGREST_URL), init)
    })
    await withAdmin(async (client) => {
      await client.query("DELETE FROM kinds WHERE true")
      await client.query(FULL_ROW)
      await client.query("INSERT INTO kinds (label) VALUES ('empty')")
    })
  })
  afterAll(async () => {
    vi.unstubAllGlobals()
    await pool.end()
  })

  const reads: [string, (client: Client) => PromiseLike<QueryResult<unknown>>][] = [
    ["every column type, full and empty", (c) => c.from("kinds").select("*, id:label").order("label")],
    ["JSON paths and a cast", (c) => c.from("kinds").select("label, inner:doc->a->b, word:plain_json->>b, big_text:big::text").eq("label", "full")],
    ["to-one embeds named by a hint", (c) => c.from("posts").select("id, title, author:authors!author_id(name), editor:authors!editor_id(name)").order("id")],
    ["to-many and one-to-one embeds", (c) => c.from("authors").select("name, posts!author_id(title), profiles(bio)").order("id")],
    ["a many-to-many embed", (c) => c.from("posts").select("title, tags(label)").order("id")],
    ["an inner embed filtered by its own column", (c) => c.from("posts").select("title, author:authors!author_id!inner(name)").eq("author.name", "Ann").order("id")],
    ["or, in, like and is", (c) => c.from("posts").select("id").or("rank.gt.2,title.eq.orphan").order("id")],
    ["in with a comma in a value", (c) => c.from("posts").select("id").in("title", ["first", "third, with a comma"]).order("id")],
    ["like with a star", (c) => c.from("posts").select("title").like("title", "*ir*").order("id")],
    ["is null and not is null", (c) => c.from("posts").select("id, rank").not("rank", "is", null).order("rank", { ascending: false })],
    ["order with nulls first, and a range", (c) => c.from("posts").select("id, rank").order("rank", { nullsFirst: true }).range(1, 2)],
    ["an exact count", (c) => c.from("posts").select("id", { count: "exact" }).gte("rank", 2).order("id")],
    ["a nested or", (c) => c.from("posts").select("id").or("and(rank.gte.2,rank.lte.3),title.eq.second").order("id")],
    ["a column that does not exist", (c) => c.from("posts").select("nope")],
    ["a relation that does not exist", (c) => c.from("posts").select("id, nothing(*)")],
    ["single() on no rows", (c) => c.from("posts").select("id").eq("id", 999).single()],
    ["a value the column cannot hold", (c) => c.from("posts").select("id").eq("id", "not a number")],
  ]

  for (const [name, read] of reads) {
    it(`reads ${name} the same`, async () => {
      expect(outcome(await read(db))).toEqual(outcome(await read(rest)))
    })
  }

  it("can tell two answers apart: the driver's own parse of the same row differs (control)", async () => {
    const viaDriver = await withAdmin(async (client) => (await client.query<Record<string, unknown>>("SELECT * FROM kinds WHERE label = 'full'")).rows)
    const viaRest = await rest.from("kinds").select("*").eq("label", "full")
    expect(viaDriver).not.toEqual(viaRest.data)
  })

  /** Writes through each client in turn, under its own label, and compares the stored rows read back through the API. */
  async function bothWrite(write: (client: Client, label: string) => PromiseLike<QueryResult<unknown>>): Promise<void> {
    const viaRest = outcome(await write(rest, "rest"))
    const viaServer = outcome(await write(db, "server"))
    expect(viaServer.code).toEqual(viaRest.code)
    expect(viaServer.status).toEqual(viaRest.status)
    const stored = async (prefix: string): Promise<unknown> => {
      const { data } = await rest.from("kinds").select("*").like("label", `${prefix}*`).order("label")
      return data?.map(({ id: _id, label, ...row }) => ({ ...row, label: String(label).slice(prefix.length) }))
    }
    expect(await stored("server")).toEqual(await stored("rest"))
  }

  it("inserts every column type the same", async () => {
    await bothWrite((c, label) =>
      c.from("kinds").insert({
        label: `${label}-full`, big: 9007199254740993n, num: "1.10", ts: "2026-11-23T12:19:24.123456+00:00", plain_ts: "2026-11-23T12:19:24.5",
        day: "2026-11-23", span: "1 day 02:03:04", bytes: "\\xdeadbeef", doc: { a: [1, "x"] }, plain_json: { b: null },
        bigs: [9007199254740993n, 1n], nums: ["1.10"], stamps: ["2026-11-23T12:19:24.123456+00:00"], uid: "b0e7c7a2-3c4e-4b8e-9a5e-0d2b5f0e9c11",
        flag: false, ratio: 0.1, small: 7, words: ["a", "b c"], addr: "10.0.0.1/24",
      }),
    )
  })

  it("inserts rows with different keys the same, defaults included", async () => {
    await bothWrite((c, label) => c.from("kinds").insert([{ label: `${label}-m1`, big: 1n }, { label: `${label}-m2`, status: "set" }]))
  })

  it("returns written rows the same", async () => {
    const write = (c: Client, label: string) =>
      c.from("kinds").insert({ label: `${label}-ret`, big: 5n }).select("label, big, made, status").single()
    const viaRest = await write(rest, "rest")
    const viaServer = await write(db, "server")
    // The label differs by design: each client wrote its own.
    const unlabelled = (result: QueryResult<unknown>): unknown => {
      const { data } = result
      return typeof data === "object" && data !== null ? { ...outcome(result), data: { ...data, label: "" } } : outcome(result)
    }
    expect(unlabelled(viaServer)).toEqual(unlabelled(viaRest))
  })

  it("updates, upserts and deletes the same", async () => {
    await bothWrite(async (c, label) => {
      await c.from("kinds").insert({ label: `${label}-u`, big: 1n })
      await c.from("kinds").update({ big: 2n, status: "changed" }).eq("label", `${label}-u`)
      await c.from("kinds").upsert({ label: `${label}-u`, big: 3n }, { onConflict: "label" })
      await c.from("kinds").insert({ label: `${label}-gone` })
      return c.from("kinds").delete().eq("label", `${label}-gone`).select("label")
    })
  })

  it("refuses a duplicate the same", async () => {
    await bothWrite((c) => c.from("kinds").insert({ label: "full" }))
  })
})
