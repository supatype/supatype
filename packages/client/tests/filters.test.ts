import { describe, it, expect, vi, beforeEach } from "vitest"
import { QueryBuilder, MutationBuilder } from "../src/query.js"
import { fetchCall, fetchReturning, header, type FetchMock } from "./support/fetch-mock.js"

const BASE = "http://localhost:18473"
const PATH = "/rest/v1/posts"
const HEADERS: Record<string, string> = { apikey: "anon-key", "Content-Type": "application/json" }

interface Post { id: string; title: string; tags: string[]; meta: Record<string, unknown> }

function stubFetch(): FetchMock {
  const fetch = fetchReturning([])
  vi.stubGlobal("fetch", fetch)
  return fetch
}

/** The filters exactly as PostgREST will read them, after URL decoding. */
function sentFilters(fetch: FetchMock): string[] {
  return [...new URL(fetchCall(fetch).url).searchParams.entries()].map(([key, value]) => `${key}=${value}`)
}

describe("contains / containedBy: PostgREST operand syntax", () => {
  beforeEach(() => vi.restoreAllMocks())

  it("an array becomes a Postgres array literal, not JSON", async () => {
    const fetch = stubFetch()
    await new QueryBuilder<Post>(BASE, PATH, HEADERS).contains("tags", ["a", "b"])
    expect(sentFilters(fetch)).toEqual(["tags=cs.{a,b}"])
  })

  it("array elements PostgreSQL would split or misread are quoted and escaped", async () => {
    const fetch = stubFetch()
    await new QueryBuilder<Post>(BASE, PATH, HEADERS).containedBy("tags", [
      "plain",
      "a,b",
      "with space",
      'say "hi"',
      "back\\slash",
      "{brace}",
      "",
      "null",
      7,
      null,
    ])
    expect(sentFilters(fetch)).toEqual([
      'tags=cd.{plain,"a,b","with space","say \\"hi\\"","back\\\\slash","{brace}","","null",7,NULL}',
    ])
  })

  it("an object becomes JSON, for jsonb columns", async () => {
    const fetch = stubFetch()
    await new QueryBuilder<Post>(BASE, PATH, HEADERS).contains("meta", { tier: "gold" })
    expect(sentFilters(fetch)).toEqual(['meta=cs.{"tier":"gold"}'])
  })

  it("a string is sent as written, for range types and hand-written literals", async () => {
    const fetch = stubFetch()
    await new QueryBuilder<Post>(BASE, PATH, HEADERS).containedBy("during", "[2026-01-01,2026-02-01)")
    expect(sentFilters(fetch)).toEqual(["during=cd.[2026-01-01,2026-02-01)"])
  })
})

describe("in(): values PostgREST would split are quoted", () => {
  beforeEach(() => vi.restoreAllMocks())

  it("quotes a value holding a comma or parenthesis", async () => {
    const fetch = stubFetch()
    await new QueryBuilder<Post>(BASE, PATH, HEADERS).in("title", ["a,b", "c(d)", "plain", 3])
    expect(sentFilters(fetch)).toEqual(['title=in.("a,b","c(d)",plain,3)'])
  })
})

describe("MutationBuilder: the same filter set as QueryBuilder", () => {
  beforeEach(() => vi.restoreAllMocks())

  it("update can filter with every query operator", async () => {
    const fetch = stubFetch()
    await new MutationBuilder<Post>(BASE, PATH, HEADERS, "PATCH", { title: "x" })
      .gt("views", 1)
      .gte("likes", 2)
      .lt("rank", 3)
      .lte("score", 4)
      .like("title", "%a%")
      .ilike("body", "%B%")
      .is("deleted_at", null)
      .not("status", "eq", "draft")
      .or("owner.eq.1,owner.eq.2")
      .contains("tags", ["a"])
      .containedBy("meta", { k: 1 })
      .match({ author: "ann", lang: "en" })
    expect(sentFilters(fetch)).toEqual([
      "views=gt.1",
      "likes=gte.2",
      "rank=lt.3",
      "score=lte.4",
      "title=like.%a%",
      "body=ilike.%B%",
      "deleted_at=is.null",
      "status=not.eq.draft",
      "or=(owner.eq.1,owner.eq.2)",
      "tags=cs.{a}",
      'meta=cd.{"k":1}',
      "author=eq.ann",
      "lang=eq.en",
    ])
  })

  it("delete can filter with a range and a pattern", async () => {
    const fetch = stubFetch()
    await new MutationBuilder<Post>(BASE, PATH, HEADERS, "DELETE").lt("created_at", "2026-01-01").ilike("title", "tmp%")
    expect(fetchCall(fetch).init.method).toBe("DELETE")
    expect(sentFilters(fetch)).toEqual(["created_at=lt.2026-01-01", "title=ilike.tmp%"])
  })

  it("query and mutation produce identical filters for the same chain", async () => {
    const queryFetch = stubFetch()
    await new QueryBuilder<Post>(BASE, PATH, HEADERS).eq("a", 1).neq("b", 2).in("c", [3, 4]).match({ d: 5 })
    const query = sentFilters(queryFetch)
    vi.restoreAllMocks()
    const mutationFetch = stubFetch()
    await new MutationBuilder<Post>(BASE, PATH, HEADERS, "DELETE").eq("a", 1).neq("b", 2).in("c", [3, 4]).match({ d: 5 })
    expect(sentFilters(mutationFetch)).toEqual(query)
  })
})

describe("MutationBuilder: delete().select() returns the deleted rows", () => {
  beforeEach(() => vi.restoreAllMocks())

  it("asks PostgREST for the representation once select() is called", async () => {
    const fetch = stubFetch()
    await new MutationBuilder<Post>(BASE, PATH, HEADERS, "DELETE").eq("id", "1").select("id")
    expect(header(fetchCall(fetch).init, "Prefer")).toBe("return=representation")
  })

  it("a plain delete still asks for no body", async () => {
    const fetch = stubFetch()
    await new MutationBuilder<Post>(BASE, PATH, HEADERS, "DELETE").eq("id", "1")
    expect(header(fetchCall(fetch).init, "Prefer")).toBeNull()
  })

  it("an upsert keeps both preferences, without a stray comma", async () => {
    const fetch = stubFetch()
    await new MutationBuilder<Post>(BASE, PATH, HEADERS, "POST", { id: "1" }, { upsert: true }).select("id")
    expect(header(fetchCall(fetch).init, "Prefer")).toBe("resolution=merge-duplicates,return=representation")
  })
})

describe("containsAny: a substring match on any of several columns", () => {
  beforeEach(() => vi.restoreAllMocks())

  const sentOr = async (columns: string[], text: string): Promise<string[]> => {
    const fetch = stubFetch()
    await new QueryBuilder<Post>(BASE, PATH, HEADERS).containsAny(columns, text)
    return sentFilters(fetch)
  }

  it("matches each column case-insensitively, in one or filter", async () => {
    expect(await sentOr(["title", "body"], "alpha")).toEqual(['or=(title.ilike."%alpha%",body.ilike."%alpha%")'])
  })

  it("reads a percent sign, an underscore and a backslash as themselves", async () => {
    expect(await sentOr(["title"], String.raw`50%_\x`)).toEqual([String.raw`or=(title.ilike."%50\\%\\_\\\\x%")`])
  })

  it("keeps a comma, a parenthesis and a double quote in the text from splitting the list", async () => {
    expect(await sentOr(["title", "body"], 'a,b) "c"')).toEqual(['or=(title.ilike."%a,b) \\"c\\"%",body.ilike."%a,b) \\"c\\"%")'])
  })

  it("adds no filter when there is no text or no column, so every row stays", async () => {
    expect(await sentOr(["title"], "")).toEqual([])
    expect(await sentOr([], "alpha")).toEqual([])
  })
})
