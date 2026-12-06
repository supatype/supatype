/**
 * What `useQuery` sends for the three options a list needs beyond a plain read: a text search over
 * several columns, a row count, and an order over more than one column. Each is sent as the parameters PostgREST reads.
 */

import React from "react"
import { afterEach, describe, expect, it, vi } from "vitest"
import { act, create } from "react-test-renderer"
import { createClient, type AnyDatabase } from "@supatype/client"
import { SupatypeProvider } from "../src/context.js"
import { useQuery, type UseQueryOptions, type UseQueryResult } from "../src/useQuery.js"

interface Sent {
  path: string
  prefer: string | null
}

function stubFetch(): Sent[] {
  const sent: Sent[] = []
  vi.stubGlobal("fetch", vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url)
    sent.push({ path: decodeURIComponent(url.pathname + url.search), prefer: new Headers(init?.headers).get("Prefer") })
    return new Response(JSON.stringify([{ id: 1 }]), {
      status: 200,
      headers: { "Content-Type": "application/json", "Content-Range": "0-0/42" },
    })
  }))
  return sent
}

async function queryOnce(options: UseQueryOptions): Promise<{ sent: Sent[]; result: UseQueryResult<unknown> | null }> {
  const sent = stubFetch()
  const probe: { result: UseQueryResult<unknown> | null } = { result: null }
  function Probe(): null {
    probe.result = useQuery<AnyDatabase>("posts", options)
    return null
  }
  const client = createClient<AnyDatabase>({ url: "http://localhost:9999", anonKey: "anon" })
  await act(async () => {
    create(<SupatypeProvider client={client}><Probe /></SupatypeProvider>)
  })
  return { sent, result: probe.result }
}

afterEach(() => {
  vi.unstubAllGlobals()
})

describe("useQuery options for a list", () => {
  it("sends a search as one or filter that matches each column, quoted by the client", async () => {
    const { sent } = await queryOnce({ search: { columns: ["title", "body"], text: "a,b" } })
    expect(sent.map((r) => r.path)).toEqual(['/rest/v1/posts?select=*&or=(title.ilike."%a,b%",body.ilike."%a,b%")'])
  })

  it("sends no search filter for empty text", async () => {
    const { sent } = await queryOnce({ search: { columns: ["title"], text: "" } })
    expect(sent.map((r) => r.path)).toEqual(["/rest/v1/posts?select=*"])
  })

  it("names the read an answer belongs to, the same while the options are the same", async () => {
    const one = await queryOnce({ limit: 5 })
    const again = await queryOnce({ limit: 5 })
    const other = await queryOnce({ limit: 6 })
    expect(typeof one.result?.readKey).toBe("string")
    expect(again.result?.readKey).toBe(one.result?.readKey)
    expect(other.result?.readKey).not.toBe(one.result?.readKey)
  })

  it("asks for the count and hands it back", async () => {
    const { sent, result } = await queryOnce({ count: "exact" })
    expect(sent[0]?.prefer).toContain("count=exact")
    expect(result?.count).toBe(42)
  })

  it("orders by every column it is given, in order", async () => {
    const { sent } = await queryOnce({
      order: [{ column: "title", ascending: false }, { column: "id", ascending: false }],
    })
    expect(sent.map((r) => r.path)).toEqual(["/rest/v1/posts?select=*&order=title.desc.nullslast,id.desc.nullslast"])
  })

  it("still takes one order column as before", async () => {
    const { sent } = await queryOnce({ order: { column: "title" } })
    expect(sent.map((r) => r.path)).toEqual(["/rest/v1/posts?select=*&order=title.asc.nullslast"])
  })
})
