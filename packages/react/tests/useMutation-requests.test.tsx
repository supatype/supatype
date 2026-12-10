/**
 * What `useMutation` and `useQuery` send for a table named at run time.
 *
 * Both reach the table through the untyped client, because the generated row types do not survive
 * a dynamic table name. These pin the requests that come out, so typing that path cannot quietly
 * change a method, a filter or a body.
 */

import React from "react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { act, create } from "react-test-renderer"
import { createClient, forgetRegisteredDraftModels, forgetRegisteredModelKeys, registerDraftModels, registerModelKeys, type AnyDatabase } from "@supatype/client"
import { SupatypeProvider } from "../src/context.js"
import { useMutation, type MutationOperation, type UseMutationResult } from "../src/useMutation.js"
import { useQuery, type UseQueryOptions } from "../src/useQuery.js"

interface SentRequest {
  method: string
  path: string
  body: unknown
  profile: string | null
  range: string | null
}

function stubFetch(): SentRequest[] {
  const sent: SentRequest[] = []
  vi.stubGlobal("fetch", vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url)
    const headers = new Headers(init?.headers)
    sent.push({
      method: init?.method ?? "GET",
      path: decodeURIComponent(url.pathname + url.search),
      body: typeof init?.body === "string" ? JSON.parse(init.body) : init?.body ?? null,
      profile: headers.get("Accept-Profile"),
      range: headers.get("Range"),
    })
    return new Response(JSON.stringify([{ id: 1 }]), { status: 200, headers: { "Content-Type": "application/json" } })
  }))
  return sent
}

function client(): ReturnType<typeof createClient<AnyDatabase>> {
  return createClient<AnyDatabase>({ url: "http://localhost:9999", anonKey: "anon" })
}

function mutateOnce(
  operation: MutationOperation,
  ...args: Parameters<UseMutationResult<unknown>["mutate"]>
): Promise<Awaited<ReturnType<UseMutationResult<unknown>["mutate"]>>> {
  return mutateTable("posts", operation, ...args)
}

async function mutateTable(
  table: string,
  operation: MutationOperation,
  ...args: Parameters<UseMutationResult<unknown>["mutate"]>
): Promise<Awaited<ReturnType<UseMutationResult<unknown>["mutate"]>>> {
  const probe: { mutation: UseMutationResult<unknown> | null } = { mutation: null }
  function Probe(): null {
    probe.mutation = useMutation<AnyDatabase>(table, operation)
    return null
  }
  await act(async () => {
    create(<SupatypeProvider client={client()}><Probe /></SupatypeProvider>)
  })
  let result: Awaited<ReturnType<UseMutationResult<unknown>["mutate"]>> | null = null
  await act(async () => {
    result = await probe.mutation!.mutate(...args)
  })
  return result!
}

afterEach(() => {
  vi.unstubAllGlobals()
})

describe("useMutation requests", () => {
  it("inserts the rows it is given and asks for none back", async () => {
    const sent = stubFetch()
    const result = await mutateOnce("insert", [{ title: "a" }, { title: "b" }])
    expect(sent).toEqual([{ method: "POST", path: "/rest/v1/posts", body: [{ title: "a" }, { title: "b" }], profile: null, range: null }])
    expect(result).toEqual({ data: null, error: null, count: null })
  })

  it("returns the rows the server answered when select names columns", async () => {
    const sent = stubFetch()
    const result = await mutateOnce("insert", { title: "a" }, { select: "id,title" })
    expect(sent.map((r) => r.path)).toEqual(["/rest/v1/posts?select=id,title"])
    expect(result).toEqual({ data: [{ id: 1 }], error: null, count: 1 })
  })

  it("returns every column with select: true", async () => {
    const sent = stubFetch()
    const result = await mutateOnce("update", { title: "b" }, { filter: { id: 7 }, select: true })
    expect(sent.map((r) => r.path)).toEqual(["/rest/v1/posts?id=eq.7&select=*"])
    expect(result.data).toEqual([{ id: 1 }])
  })

  it("upserts with the merge preference", async () => {
    const sent = stubFetch()
    await mutateOnce("upsert", { id: 1, title: "a" })
    expect(sent).toEqual([{ method: "POST", path: "/rest/v1/posts", body: { id: 1, title: "a" }, profile: null, range: null }])
  })

  it("updates only the rows the filter names", async () => {
    const sent = stubFetch()
    await mutateOnce("update", { title: "b" }, { filter: { id: 7, status: "draft" } })
    expect(sent).toEqual([
      { method: "PATCH", path: "/rest/v1/posts?id=eq.7&status=eq.draft", body: { title: "b" }, profile: null, range: null },
    ])
  })

  it("deletes only the rows the filter names, with no body, and returns none", async () => {
    const sent = stubFetch()
    const result = await mutateOnce("delete", undefined, { filter: { id: 7 } })
    expect(sent).toEqual([{ method: "DELETE", path: "/rest/v1/posts?id=eq.7", body: null, profile: null, range: null }])
    expect(result.data).toBeNull()
  })

  it("returns the deleted rows with select", async () => {
    const sent = stubFetch()
    const result = await mutateOnce("delete", undefined, { filter: { id: 7 }, select: "id" })
    expect(sent.map((r) => r.path)).toEqual(["/rest/v1/posts?id=eq.7&select=id"])
    expect(result.data).toEqual([{ id: 1 }])
  })

  // Each used to go out as a request the server could only refuse: a POST or PATCH with no body,
  // or a PATCH whose body was a list.
  const refusals: Array<[string, MutationOperation, Parameters<UseMutationResult<unknown>["mutate"]>[0], string]> = [
    ["an insert with nothing to write", "insert", undefined, "insert needs the row or rows to write"],
    ["an upsert with nothing to write", "upsert", undefined, "upsert needs the row or rows to write"],
    ["an update with no changes", "update", undefined, "update needs one object of the changes to make"],
    ["an update given a list", "update", [{ title: "a" }], "update needs one object of the changes to make"],
  ]
  it.each(refusals)("refuses %s without a request", async (_label, operation, data, message) => {
    const sent = stubFetch()
    const result = await mutateOnce(operation, data)
    expect(sent).toEqual([])
    expect({ ...result, error: { ...result.error } }).toEqual({ data: null, error: { message }, count: null })
    expect(result.error).toBeInstanceOf(Error)
  })
})

describe("useQuery requests", () => {
  async function queryOnce(options: UseQueryOptions): Promise<SentRequest[]> {
    const sent = stubFetch()
    function Probe(): null {
      useQuery<AnyDatabase>("posts", options)
      return null
    }
    await act(async () => {
      create(<SupatypeProvider client={client()}><Probe /></SupatypeProvider>)
    })
    return sent
  }

  it("applies every option to one GET", async () => {
    const sent = await queryOnce({
      select: "id,title",
      filter: { status: "published" },
      order: { column: "created_at", ascending: false },
      limit: 10,
      offset: 20,
    })
    expect(sent).toHaveLength(1)
    expect(sent[0]!.method).toBe("GET")
    // 0.9.1 release test (FF15): the page went out as `?limit=10` plus a `Range: 20-29` header,
    // which PostgREST refuses with 416. It is one pair of query parameters now.
    expect(sent[0]!.path).toBe(
      "/rest/v1/posts?select=id,title&status=eq.published&order=created_at.desc.nullslast&limit=10&offset=20",
    )
    expect(sent[0]!.profile).toBeNull()
    expect(sent[0]!.range).toBeNull()
  })

  // An offset with no limit was dropped here, while the Vue, Svelte and Solid queries read a page
  // of 100 from it. They share one default now.
  it("reads a page of 100 from an offset with no limit", async () => {
    const sent = await queryOnce({ offset: 20 })
    expect(sent[0]!.path).toBe("/rest/v1/posts?select=*&offset=20&limit=100")
  })

  it("reads the draft schema when asked", async () => {
    const sent = await queryOnce({ draft: true })
    expect(sent[0]!.path).toBe("/rest/v1/posts?select=*")
    expect(sent[0]!.profile).toBe("draft")
  })
})

describe("useMutation update on a model that keeps drafts", () => {
  const ID = "7b1f115e-418d-4e92-91d0-f199ebd06e5e"

  /** Answers as the database does: the matched keys, `save_drafts`' answer, then the draft rows. */
  function stubDraftsServer(): SentRequest[] {
    const sent = stubFetch()
    const answers = [[{ id: ID }], [{ record_id: ID, version: 2, status: "draft" }], [{ id: ID, title: "b" }]]
    vi.mocked(fetch).mockImplementation(async (input, init) => {
      const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url)
      const body = typeof init?.body === "string" ? JSON.parse(init.body) : null
      sent.push({ method: init?.method ?? "GET", path: decodeURIComponent(url.pathname + url.search), body, profile: new Headers(init?.headers).get("Accept-Profile"), range: null })
      return new Response(JSON.stringify(answers[sent.length - 1] ?? []), { status: 200, headers: { "Content-Type": "application/json" } })
    })
    return sent
  }

  beforeEach(() => registerDraftModels({ version: 1, tables: { posts: { primaryKey: "id" } } }))
  afterEach(() => forgetRegisteredDraftModels())

  it("saves a draft of each matched record and returns the drafts, leaving the live row alone", async () => {
    const sent = stubDraftsServer()
    const result = await mutateOnce("update", { title: "b" }, { filter: { id: ID }, select: true })
    expect(sent.map((r) => `${r.method} ${r.path}`)).toEqual([
      `GET /rest/v1/posts?id=eq.${ID}&select=id`,
      "POST /rest/v1/rpc/save_drafts",
      `GET /rest/v1/posts?select=*&id=in.(${ID})`,
    ])
    expect(sent[1]!.body).toEqual({ model_table: "posts", record_ids: [ID], data: { title: "b" }, publish: false })
    expect(sent[2]!.profile).toBe("draft")
    expect(result).toEqual({ data: [{ id: ID, title: "b" }], error: null, count: 1 })
  })

  it("publishes in the same call when asked", async () => {
    const sent = stubDraftsServer()
    await mutateOnce("update", { title: "b" }, { filter: { id: ID }, publish: true })
    expect(sent[1]!.body).toEqual({ model_table: "posts", record_ids: [ID], data: { title: "b" }, publish: true })
  })
})

describe("useMutation increment and decrement", () => {
  const ID = "7b1f115e-418d-4e92-91d0-f199ebd06e5e"

  /** Answers the function with the new value and a read with the row. */
  function stubIncrementServer(): SentRequest[] {
    const sent = stubFetch()
    vi.mocked(fetch).mockImplementation(async (input, init) => {
      const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url)
      const body = typeof init?.body === "string" ? JSON.parse(init.body) : null
      sent.push({ method: init?.method ?? "GET", path: decodeURIComponent(url.pathname + url.search), body, profile: null, range: null })
      const answer = url.pathname.endsWith("/rpc/increment") ? { title: 9 } : [{ title: 8 }]
      return new Response(JSON.stringify(answer), { status: 200, headers: { "Content-Type": "application/json" } })
    })
    return sent
  }

  beforeEach(() => registerModelKeys({ version: 1, tables: { posts: { primaryKey: "id" } } }))
  afterEach(() => forgetRegisteredModelKeys())

  it("passes increment through to supatype.increment, with the filter naming the row", async () => {
    const sent = stubIncrementServer()
    const result = await mutateOnce("increment", { title: 5 }, { filter: { id: ID } })
    expect(sent.map((r) => `${r.method} ${r.path}`)).toEqual(["POST /rest/v1/rpc/increment"])
    expect(sent[0]!.body).toEqual({ model_table: "posts", record_id: ID, deltas: { title: 5 }, returning: false })
    expect(result).toEqual({ data: null, error: null, count: null })
  })

  it("passes decrement through with the sign flipped", async () => {
    const sent = stubIncrementServer()
    await mutateOnce("decrement", { title: 5 }, { filter: { id: ID } })
    expect(sent[0]!.body).toMatchObject({ deltas: { title: -5 } })
  })

  it("returns the row with the new value when select names columns", async () => {
    stubIncrementServer()
    const result = await mutateOnce("increment", { title: 1 }, { filter: { id: ID }, select: "title" })
    expect(result).toEqual({ data: [{ title: 9 }], error: null, count: 1 })
  })
})

describe("useMutation update on a drafts model with a composite key", () => {
  const ACME_3 = { org: "acme", seat: 3 }

  /** Answers as the database does: the matched keys, `save_drafts`' answer naming `record_key`, then the draft rows. */
  function stubCompositeServer(): SentRequest[] {
    const sent = stubFetch()
    const answers = [[ACME_3], [{ record_key: ACME_3, version: 2, status: "draft" }], [{ ...ACME_3, role: "admin" }]]
    vi.mocked(fetch).mockImplementation(async (input, init) => {
      const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url)
      const body = typeof init?.body === "string" ? JSON.parse(init.body) : null
      sent.push({ method: init?.method ?? "GET", path: decodeURIComponent(url.pathname + url.search), body, profile: new Headers(init?.headers).get("Accept-Profile"), range: null })
      return new Response(JSON.stringify(answers[sent.length - 1] ?? []), { status: 200, headers: { "Content-Type": "application/json" } })
    })
    return sent
  }

  beforeEach(() => registerDraftModels({ version: 1, tables: { memberships: { primaryKeys: ["org", "seat"] } } }))
  afterEach(() => forgetRegisteredDraftModels())

  it("names each matched record by its whole key and reads the drafts back by it", async () => {
    const sent = stubCompositeServer()
    const result = await mutateTable("memberships", "update", { role: "admin" }, { filter: { org: "acme" }, select: true })
    expect(sent.map((r) => `${r.method} ${r.path}`)).toEqual([
      "GET /rest/v1/memberships?org=eq.acme&select=org,seat",
      "POST /rest/v1/rpc/save_drafts",
      "GET /rest/v1/memberships?select=*&or=(and(org.eq.\"acme\",seat.eq.3))",
    ])
    expect(sent[1]!.body).toEqual({
      model_table: "memberships",
      record_ids: [{ org: "acme", seat: "3" }],
      data: { role: "admin" },
      publish: false,
    })
    expect(sent[2]!.profile).toBe("draft")
    expect(result).toEqual({ data: [{ ...ACME_3, role: "admin" }], error: null, count: 1 })
  })
})
