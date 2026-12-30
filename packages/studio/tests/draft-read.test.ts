import { describe, expect, it } from "vitest"
import { draftHeaders, draftQuery } from "../src/lib/draft-read.js"

/** What Studio will put into a read it makes for the preview's page. */

const decoded = (query: string): string | null => {
  const out = draftQuery(query)
  return out === null ? null : decodeURIComponent(out).replaceAll("+", " ")
}

describe("the query", () => {
  it.each([
    "",
    "select=*",
    "select=id,heading:title,data->meta->>kind,views::text",
    "order=navOrder.asc,title.desc.nullslast&limit=10&offset=20",
    "title=eq.Home&views=gte.3&slug=not.in.(a,b)&body=ilike.*(x)*",
    "or=(views.eq.1,and(views.eq.2,title.eq.x))",
    "search=fts(english).word",
  ])("keeps %j", (query) => {
    expect(decoded(query)).toBe(query)
  })

  it.each([
    ["an embed", "select=*,author:people(name)"],
    ["a hinted embed", "select=people!inner(*)"],
    ["a spread", "select=...people(name)"],
    ["an aggregate", "select=views.sum()"],
    ["an embed hidden after a comma", "select=id&select=people(*)"],
    ["an order by another table", "order=author(name)"],
    ["a filter on another table", "author.name=eq.Ann"],
    ["a logic tree of another table", "author.or=(name.eq.Ann)"],
    ["a filter with no operator", "title=Home"],
    ["a logic tree without brackets", "or=title.eq.x"],
    ["a limit that is no number", "limit=all"],
    ["a name no column has", "constructor(x)=eq.1"],
    ["too long a query", `title=eq.${"x".repeat(8000)}`],
    ["too many parameters", Array.from({ length: 51 }, (_, n) => `c${n}=eq.1`).join("&")],
  ])("refuses %s", (_what, query) => {
    expect(draftQuery(query)).toBeNull()
  })

  it("is rebuilt, so that nothing in it can end the query", () => {
    expect(draftQuery("title=eq.a#b")).toBe("title=eq.a%23b")
    expect(draftQuery("title=eq.a%23b%26select%3Dx")).toBe("title=eq.a%23b%26select%3Dx")
  })
})

describe("the headers", () => {
  it("keeps what shapes the answer", () => {
    expect(draftHeaders({ Accept: "application/vnd.pgrst.object+json", "Range-Unit": "items", Prefer: "count=planned" })).toEqual({
      accept: "application/vnd.pgrst.object+json", "range-unit": "items", prefer: "count=planned",
    })
  })

  it.each<[string, Record<string, string>]>([
    ["a login", { Authorization: "Bearer x" }],
    ["a profile", { "Accept-Profile": "supatype" }],
    ["a write preference", { Prefer: "return=representation" }],
    ["another format", { Accept: "text/csv" }],
  ])("refuses %s", (_what, headers) => {
    expect(draftHeaders(headers)).toBeNull()
  })
})
