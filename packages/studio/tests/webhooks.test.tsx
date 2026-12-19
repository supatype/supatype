// @vitest-environment jsdom
import React from "react"
import { MemoryRouter } from "react-router-dom"
import { describe, expect, it, vi } from "vitest"
import { AdminClientContext } from "../src/hooks/useAdminClient.js"
import { AdminConfigContext } from "../src/hooks/useAdminConfig.js"
import { PlatformCtx } from "../src/hooks/usePlatform.js"
import type { WebhookDelivery, WebhookEntry } from "../src/lib/webhooks-admin.js"
import { Webhooks } from "../src/views/Webhooks.js"
import { act, button, isolateEachTest, mount, settle, testClient, testConfig } from "./support.js"

const CLIENT = testClient({ url: "http://localhost:8000/studio/proxy", token: "token", serviceRoleKey: "service" })

const WEBHOOK: WebhookEntry = {
  name: "postEvents",
  model: "Post",
  table: "post",
  events: ["create", "update"],
  url: "https://example.com/hooks/posts",
  secretFromEnv: "POST_WEBHOOK_SECRET",
}

const FAILED: WebhookDelivery = {
  id: "d1",
  seq: 1,
  eventId: "0/10:public.post:insert:0:postEvents",
  webhook: "postEvents",
  model: "Post",
  table: "post",
  event: "create",
  status: "failed",
  payload: {},
  attempts: 1,
  cycleAttempts: 1,
  occurredAt: "2026-12-12T10:00:00Z",
  createdAt: "2026-12-12T10:00:00Z",
  nextAttemptAt: null,
  lastAttemptAt: "2026-12-12T10:00:01Z",
  finishedAt: "2026-12-12T10:00:01Z",
  responseStatus: 500,
  error: "the target answered 500",
  attemptLog: [
    {
      id: 1,
      attemptNumber: 1,
      status: "failed",
      startedAt: "2026-12-12T10:00:00Z",
      finishedAt: "2026-12-12T10:00:01Z",
      durationMs: 1000,
      responseStatus: 500,
      error: "the target answered 500",
    },
  ],
}

interface Call {
  method: string
  path: string
}

interface Server {
  listing: () => Response
  deliveries: () => Response
  resend: () => Response
  calls: Call[]
}

function serving(overrides: Partial<Server> = {}): Server {
  const server: Server = {
    listing: () => Response.json({ webhooks: [WEBHOOK] }),
    deliveries: () => Response.json({ deliveries: [FAILED] }),
    resend: () => Response.json({ delivery: { ...FAILED, status: "pending" } }),
    calls: [],
    ...overrides,
  }
  vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(input instanceof Request ? input.url : String(input))
    const path = url.pathname.replace(/^.*\/admin\/v1\/webhooks/, "")
    const method = init?.method ?? "GET"
    server.calls.push({ method, path })
    if (method === "POST" && /\/resend$/.test(path)) return server.resend()
    if (/\/deliveries$/.test(path)) return server.deliveries()
    return server.listing()
  })
  return server
}

isolateEachTest()

async function show(): Promise<HTMLElement> {
  const view = await mount(
    <MemoryRouter initialEntries={["/webhooks"]}>
      <PlatformCtx.Provider value={{ platformUrl: undefined, projectRef: undefined }}>
        <AdminConfigContext.Provider value={testConfig()}>
          <AdminClientContext.Provider value={CLIENT}>
            <Webhooks />
          </AdminClientContext.Provider>
        </AdminConfigContext.Provider>
      </PlatformCtx.Provider>
    </MemoryRouter>,
  )
  await settle()
  return view.container
}

const textOf = (el: HTMLElement): string => el.textContent ?? ""

describe("the webhook list", () => {
  it("lists each schema webhook with its model, table, events and target", async () => {
    serving()
    const text = textOf(await show())
    expect(text).toContain("postEvents")
    expect(text).toContain("Post")
    expect(text).toContain("create, update")
    expect(text).toContain("https://example.com/hooks/posts")
  })

  it("says there are no webhooks when the server lists none", async () => {
    serving({ listing: () => Response.json({ webhooks: [] }) })
    expect(textOf(await show())).toContain("No webhooks")
  })

  it("reports a refused list with its status and the server's words", async () => {
    serving({ listing: () => Response.json({ error: "service role key required" }, { status: 401, statusText: "Unauthorized" }) })
    const text = textOf(await show())
    expect(text).toContain("401")
    expect(text).toContain("service role key required")
    expect(text).not.toContain("No webhooks")
  })
})

describe("deliveries", () => {
  it("shows each delivery with its status, attempts and attempt detail", async () => {
    const server = serving()
    const container = await show()
    await act(() => { button(container, "Deliveries").click() })
    await settle()
    expect(server.calls).toContainEqual({ method: "GET", path: "/postEvents/deliveries" })
    const text = textOf(container)
    expect(text).toContain("Deliveries for postEvents")
    expect(text).toContain("failed")
    expect(text).toContain("#1 failed 500")
    expect(text).toContain("the target answered 500")
  })

  it("resends a delivery and refreshes its row", async () => {
    let listed = 0
    const server = serving({
      deliveries: () => {
        const delivered: WebhookDelivery = {
          ...FAILED,
          status: "delivered",
          attempts: 2,
          responseStatus: 204,
          error: undefined,
          attemptLog: [...FAILED.attemptLog, { ...FAILED.attemptLog[0]!, id: 2, attemptNumber: 2, status: "delivered", responseStatus: 204, error: undefined }],
        }
        return Response.json({ deliveries: [listed++ === 0 ? FAILED : delivered] })
      },
    })
    const container = await show()
    await act(() => { button(container, "Deliveries").click() })
    await settle()
    await act(() => { button(container, "Resend").click() })
    await settle()
    expect(server.calls.filter((call) => call.method === "POST")).toEqual([
      { method: "POST", path: "/postEvents/deliveries/d1/resend" },
    ])
    const text = textOf(container)
    expect(text).toContain("delivered")
    expect(text).toContain("#2 delivered 204")
  })

  it("reports a refused resend instead of hiding it", async () => {
    serving({ resend: () => Response.json({ error: "no such webhook delivery" }, { status: 404, statusText: "Not Found" }) })
    const container = await show()
    await act(() => { button(container, "Deliveries").click() })
    await settle()
    await act(() => { button(container, "Resend").click() })
    await settle()
    const text = textOf(container)
    expect(text).toContain("Could not resend the delivery")
    expect(text).toContain("404")
  })
})
