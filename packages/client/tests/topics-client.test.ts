/**
 * `client.topics` through a real client: the request a publish makes, and how a refusal reads back.
 * The functions behind it are the engine's generated `topics.*`, which are reached over PostgREST
 * with `Content-Profile: topics`.
 */

import { afterEach, describe, expect, it, vi } from "vitest"
import { createClient, TopicGroupBusyError, TopicPermissionError } from "../src/index.js"

const BASE = "http://localhost:18474"
const ANON_KEY = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJyb2xlIjoiYW5vbiJ9.test"

afterEach(() => {
  vi.unstubAllGlobals()
})

interface Seen {
  url: string
  profile: string | null
  body: unknown
}

function answer(status: number, body: unknown, seen: Seen[]): void {
  vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
    seen.push({
      url,
      profile: new Headers(init?.headers).get("Content-Profile"),
      body: typeof init?.body === "string" ? JSON.parse(init.body) : undefined,
    })
    return new Response(status === 204 ? null : JSON.stringify(body), { status, headers: { "content-type": "application/json" } })
  })
}

describe("client.topics", () => {
  it("publishes through the topics profile with the snake name and the event", async () => {
    const seen: Seen[] = []
    answer(204, null, seen)
    const client = createClient({ url: BASE, anonKey: ANON_KEY })

    const result = await client.topics["orderEvents"]?.publish({ orderId: "o-1" })

    expect(result?.error).toBeNull()
    expect(seen).toEqual([
      { url: `${BASE}/rest/v1/rpc/publish`, profile: "topics", body: { topic: "order_events", event: { orderId: "o-1" } } },
    ])
  })

  it("reads a 42501 from the database as a permission error", async () => {
    answer(403, { code: "42501", message: "permission denied for topic order_events" }, [])
    const client = createClient({ url: BASE, anonKey: ANON_KEY })

    const result = await client.topics["orderEvents"]?.publish({})

    expect(result?.error).toBeInstanceOf(TopicPermissionError)
    expect(result?.error?.code).toBe("42501")
  })

  it("reads PT409 on claim as a busy group", async () => {
    answer(409, { code: "PT409", message: "group busy" }, [])
    const client = createClient({ url: BASE, anonKey: ANON_KEY })
    const topic = client.topics["orderEvents"]

    const error = await (async () => {
      for await (const _ of topic?.consume({ group: "fulfilment" }) ?? []) return null
      return null
    })().catch((e: unknown) => e)

    expect(error).toBeInstanceOf(TopicGroupBusyError)
  })

  it("is not mistaken for a promise when awaited", async () => {
    const client = createClient({ url: BASE, anonKey: ANON_KEY })
    expect(await client.topics).toBe(client.topics)
  })
})
