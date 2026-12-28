/**
 * `client.queues` through a real client: the requests it makes of the generated `queues.*`
 * functions, which are reached over PostgREST with `Content-Profile: queues`.
 */

import { afterEach, describe, expect, it, vi } from "vitest"
import { createClient, QueuePermissionError } from "../src/index.js"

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

function answer(respond: (url: string) => { status: number; body?: unknown }, seen: Seen[]): void {
  vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
    seen.push({
      url,
      profile: new Headers(init?.headers).get("Content-Profile"),
      body: typeof init?.body === "string" ? JSON.parse(init.body) : undefined,
    })
    const { status, body } = respond(url)
    return new Response(status === 204 ? null : JSON.stringify(body), { status, headers: { "content-type": "application/json" } })
  })
}

describe("client.queues", () => {
  it("sends through the queues profile", async () => {
    const seen: Seen[] = []
    answer(() => ({ status: 204 }), seen)
    const client = createClient({ url: BASE, anonKey: ANON_KEY })

    const result = await client.queues["sendWelcome"]?.send({ userId: "u-1" }, { delay: "10 minutes" })

    expect(result?.error).toBeNull()
    expect(seen).toEqual([
      {
        url: `${BASE}/rest/v1/rpc/send`,
        profile: "queues",
        body: { queue: "send_welcome", message: { userId: "u-1" }, delay: "10 minutes" },
      },
    ])
  })

  it("receives, settles and releases through the same profile", async () => {
    const seen: Seen[] = []
    const rows = [{ id: "0:0", attempt: 1, message: {}, sent_at: "s", visible_at: "v" }]
    answer((url) => ({ status: 200, body: url.endsWith("/receive") ? rows : url.endsWith("/settle") ? [] : 1 }), seen)
    const client = createClient({ url: BASE, anonKey: ANON_KEY })

    for await (const batch of client.queues["sendWelcome"]?.consume() ?? []) {
      for (const message of batch.messages) batch.ack(message)
      break
    }

    expect(seen.map((s) => [s.url.slice(`${BASE}/rest/v1/rpc/`.length), s.profile])).toEqual([
      ["receive", "queues"],
      ["settle", "queues"],
      ["release", "queues"],
    ])
  })

  it("reads a 42501 from the database as a permission error", async () => {
    answer(() => ({ status: 403, body: { code: "42501", message: "permission denied for queue send_welcome" } }), [])
    const client = createClient({ url: BASE, anonKey: ANON_KEY })

    const result = await client.queues["sendWelcome"]?.send({})

    expect(result?.error).toBeInstanceOf(QueuePermissionError)
  })

  it("is not mistaken for a promise when awaited", async () => {
    const client = createClient({ url: BASE, anonKey: ANON_KEY })
    expect(await client.queues).toBe(client.queues)
  })
})

describe("QueuePermissionError", () => {
  it("prints its name, which is not one of its fields", () => {
    const error = new QueuePermissionError("no")
    expect(String(error)).toBe("QueuePermissionError: no")
    expect(Object.keys(error)).not.toContain("name")
  })
})
