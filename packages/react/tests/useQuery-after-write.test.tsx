/**
 * A write through `useMutation` makes the reads of that table out of date: a read already drawn
 * reads again, and a cached read drawn afterwards is not answered from before the write. A write to
 * another table, or one the server refused, leaves reads alone.
 */

import React from "react"
import { afterEach, describe, expect, it, vi } from "vitest"
import { act, create, type ReactTestRenderer } from "react-test-renderer"
import { createClient, type AnyDatabase } from "@supatype/client"
import { SupatypeProvider } from "../src/context.js"
import { useMutation, type UseMutationResult } from "../src/useMutation.js"
import { useQuery, type UseQueryOptions, type UseQueryResult } from "../src/useQuery.js"

interface Server {
  rows: { id: number }[]
  reads: number
  /** The status writes are answered with. */
  writeStatus: number
}

function serve(): Server {
  const server: Server = { rows: [{ id: 1 }], reads: 0, writeStatus: 201 }
  vi.stubGlobal("fetch", vi.fn(async (_input: string | URL | Request, init?: RequestInit) => {
    if ((init?.method ?? "GET") === "GET") {
      server.reads += 1
      return Response.json(server.rows)
    }
    if (server.writeStatus < 300) server.rows.push({ id: server.rows.length + 1 })
    return server.writeStatus < 300 ? new Response(null, { status: server.writeStatus }) : Response.json({ message: "no" }, { status: server.writeStatus })
  }))
  return server
}

interface Seen {
  read: UseQueryResult<unknown> | null
  write: UseMutationResult<unknown> | null
}

function Probe({ seen, table, options }: { seen: Seen; table: string; options?: UseQueryOptions }): null {
  seen.read = useQuery<AnyDatabase>(table, options)
  seen.write = useMutation<AnyDatabase>("posts", "insert")
  return null
}

const client = (): ReturnType<typeof createClient<AnyDatabase>> => createClient<AnyDatabase>({ url: "http://localhost:9999", anonKey: "anon", retry: false })

async function draw(shared: ReturnType<typeof client>, table: string, options?: UseQueryOptions): Promise<{ seen: Seen; view: ReactTestRenderer }> {
  const seen: Seen = { read: null, write: null }
  let view: ReactTestRenderer | null = null
  await act(async () => {
    view = create(<SupatypeProvider client={shared}><Probe seen={seen} table={table} {...(options !== undefined && { options })} /></SupatypeProvider>)
  })
  if (view === null) throw new Error("nothing was drawn")
  return { seen, view }
}

async function writeVia(seen: Seen): Promise<void> {
  await act(async () => { await seen.write?.mutate({ title: "new" }) })
}

afterEach(() => {
  vi.unstubAllGlobals()
})

describe("a read after a write to its table", () => {
  it("reads again, and shows the new rows", async () => {
    const server = serve()
    const { seen } = await draw(client(), "posts")
    expect(seen.read?.data).toEqual([{ id: 1 }])
    await writeVia(seen)
    expect(server.reads).toBe(2)
    expect(seen.read?.data).toEqual([{ id: 1 }, { id: 2 }])
  })

  it("is not read again for a write to another table", async () => {
    const server = serve()
    const { seen } = await draw(client(), "authors")
    await writeVia(seen)
    expect(server.reads).toBe(1)
  })

  it("is not read again when the server refused the write", async () => {
    const server = serve()
    server.writeStatus = 403
    const { seen } = await draw(client(), "posts")
    await writeVia(seen)
    expect(server.reads).toBe(1)
  })

  it("is not answered from the cache when drawn after the write", async () => {
    const server = serve()
    const shared = client()
    const first = await draw(shared, "posts", { cache: { ttl: 60_000 } })
    expect(first.seen.read?.data).toEqual([{ id: 1 }])
    await writeVia(first.seen)
    await act(async () => { first.view.unmount() })
    const second = await draw(shared, "posts", { cache: { ttl: 60_000 } })
    expect(second.seen.read?.data).toEqual([{ id: 1 }, { id: 2 }])
    expect(server.reads).toBe(2)
  })
})
