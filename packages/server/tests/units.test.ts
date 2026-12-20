/** The parts that need no database: parsing, refusals, and checking a token against published keys. */
import { forgetRegisteredDraftModels, forgetRegisteredHookedTables, registerDraftModels, registerHookedTables } from "@supatype/client"
import { afterEach, describe, expect, it } from "vitest"
import { writeRefusal, type WriteRequest } from "../src/builders.js"
import { parseLogic } from "../src/filter-sql.js"
import { resolveEmbed, type SchemaFacts } from "../src/relations.js"
import { parseSelect } from "../src/select-parse.js"
import { forgetPublishedKeys, verifyUserToken } from "../src/verify-token.js"

describe("parseSelect", () => {
  it("reads columns, aliases, casts, JSON paths and nested embeds", () => {
    expect(parseSelect("id, n:big::text, doc->a->>b, author:authors!author_id!inner(name, posts(title))")).toEqual([
      { kind: "column", name: "id", path: [], alias: undefined, cast: undefined },
      { kind: "column", name: "big", path: [], alias: "n", cast: "text" },
      { kind: "column", name: "doc", path: [{ arrow: "->", key: "a" }, { arrow: "->>", key: "b" }], alias: undefined, cast: undefined },
      {
        kind: "embed",
        name: "authors",
        alias: "author",
        hint: "author_id",
        inner: true,
        fields: [
          { kind: "column", name: "name", path: [], alias: undefined, cast: undefined },
          { kind: "embed", name: "posts", alias: undefined, hint: undefined, inner: false, fields: [{ kind: "column", name: "title", path: [], alias: undefined, cast: undefined }] },
        ],
      },
    ])
  })

  it("refuses a cast that is not a type name, so nothing but a name reaches the SQL", () => {
    expect(() => parseSelect("id::text; DROP TABLE posts; --")).toThrow(/is not a type name/)
  })

  it("refuses spreads and aggregates by name rather than misreading them", () => {
    expect(() => parseSelect("...authors(name)")).toThrow(/spread/)
    expect(() => parseSelect("count()")).toThrow(/aggregates/)
  })
})

describe("parseLogic", () => {
  it("reads nested groups, negation, quoted values and lists", () => {
    expect(parseLogic('title.eq."a, b",not.and(rank.gte.2,id.in.(1,"2,3"))', "or")).toEqual({
      kind: "group",
      op: "or",
      negated: false,
      items: [
        { kind: "cond", column: "title", operator: "eq", operand: "a, b", negated: false },
        {
          kind: "group",
          op: "and",
          negated: true,
          items: [
            { kind: "cond", column: "rank", operator: "gte", operand: "2", negated: false },
            { kind: "cond", column: "id", operator: "in", operand: ["1", "2,3"], negated: false },
          ],
        },
      ],
    })
  })
})

describe("resolveEmbed", () => {
  const fk = (name: string, table: string, columns: string[], refTable: string) => ({ name, table, columns, refTable, refColumns: ["id"] })
  const facts: SchemaFacts = {
    foreignKeys: [fk("posts_author", "posts", ["author_id"], "authors"), fk("posts_editor", "posts", ["editor_id"], "authors")],
    primaryKeys: new Map(),
    uniqueKeys: new Map(),
  }

  it("asks for a hint when two keys reach the same table, as PostgREST does", () => {
    expect(() => resolveEmbed(facts, "posts", "authors", undefined)).toThrow(/more than one relationship/)
    expect(resolveEmbed(facts, "posts", "authors", "editor_id")).toMatchObject({ kind: "one", fk: { name: "posts_editor" } })
  })

  it("reads a key on the other table as to-many", () => {
    expect(resolveEmbed(facts, "authors", "posts", "posts_author")).toMatchObject({ kind: "many", table: "posts" })
  })
})

describe("writeRefusal", () => {
  const INSERT: WriteRequest = { kind: "insert", rows: [{}], onConflict: null }
  const DELETE: WriteRequest = { kind: "delete" }

  afterEach(() => {
    forgetRegisteredHookedTables()
    forgetRegisteredDraftModels()
  })

  it("refuses a write whose hooks a direct write would skip, naming them", () => {
    registerHookedTables({ version: 1, tables: { orders: { events: ["beforeChange", "afterDelete"], validators: true } } })
    expect(writeRefusal("orders", INSERT)?.message).toMatch(/orders runs beforeChange, field validators/)
    expect(writeRefusal("orders", DELETE)?.message).toMatch(/orders runs afterDelete/)
    expect(writeRefusal("orders", INSERT)?.code).toBe("hooks_not_run")
    expect(writeRefusal("lines", INSERT)).toBeNull()
  })

  it("lets a delete through when only change hooks are declared", () => {
    registerHookedTables({ version: 1, tables: { orders: { events: ["afterChange"], validators: false } } })
    expect(writeRefusal("orders", DELETE)).toBeNull()
  })

  it("refuses only an upsert on a model that keeps drafts: an insert or update goes through its drafts", () => {
    registerDraftModels({ version: 1, tables: { pages: { primaryKey: "id" } } })
    expect(writeRefusal("pages", { kind: "insert", rows: [{}], onConflict: [] })?.code).toBe("drafts_not_supported")
    expect(writeRefusal("pages", INSERT)).toBeNull()
    expect(writeRefusal("pages", { kind: "update", values: { title: "x" } })).toBeNull()
  })
})

describe("verifyUserToken with published keys", () => {
  afterEach(forgetPublishedKeys)

  function encode(value: unknown): string {
    return Buffer.from(JSON.stringify(value)).toString("base64url")
  }

  async function project(): Promise<{ sign: (claims: Record<string, unknown>) => Promise<string>; fetch: typeof fetch; asked: string[] }> {
    const keys = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"])
    const jwk = { ...(await crypto.subtle.exportKey("jwk", keys.publicKey)), kid: "k1", alg: "ES256" }
    const asked: string[] = []
    const answer = async (input: string | URL | Request): Promise<Response> => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url
      asked.push(new URL(url).pathname)
      return url.endsWith("/jwks.json") ? Response.json({ keys: [jwk] }) : new Response(null, { status: 401 })
    }
    const sign = async (claims: Record<string, unknown>): Promise<string> => {
      const body = `${encode({ alg: "ES256", kid: "k1" })}.${encode({ exp: Math.floor(Date.now() / 1000) + 60, ...claims })}`
      const signature = await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, keys.privateKey, new TextEncoder().encode(body))
      return `${body}.${Buffer.from(signature).toString("base64url")}`
    }
    return { sign, fetch: answer, asked }
  }

  it("accepts a token the published key signed, without asking the auth server", async () => {
    const { sign, fetch, asked } = await project()
    const claims = await verifyUserToken({ url: "http://p", anonKey: "k", fetch }, await sign({ sub: "u1", role: "authenticated" }))
    expect(claims.sub).toBe("u1")
    expect(asked).toEqual(["/auth/v1/.well-known/jwks.json"])
  })

  it("refuses a token whose claims were changed after signing", async () => {
    const { sign, fetch } = await project()
    const [header, , signature] = (await sign({ sub: "u1", role: "authenticated" })).split(".")
    const tampered = `${header}.${encode({ exp: Math.floor(Date.now() / 1000) + 60, sub: "u2", role: "authenticated" })}.${signature}`
    await expect(verifyUserToken({ url: "http://p", anonKey: "k", fetch }, tampered)).rejects.toMatchObject({ code: "invalid_user_token" })
  })

  it("refuses an expired token even with a good signature", async () => {
    const { sign, fetch } = await project()
    const expired = await sign({ sub: "u1", role: "authenticated", exp: Math.floor(Date.now() / 1000) - 1 })
    await expect(verifyUserToken({ url: "http://p", anonKey: "k", fetch }, expired)).rejects.toMatchObject({ code: "invalid_user_token" })
  })
})
