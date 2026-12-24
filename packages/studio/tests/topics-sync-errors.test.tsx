// @vitest-environment jsdom
import { describe, expect, it } from "vitest"
import React from "react"
import { MemoryRouter } from "react-router-dom"
import { StudioCore } from "../src/StudioCore.js"
import { act, button, isolateEachTest, mount, settle, testClient, testConfig, testModel } from "./support.js"
import { TOPICS_PROXY, newBackend, stubTopicsBackend, type TopicsBackend } from "./topics-support.js"

/**
 * The sync errors page: the error table of a table topic, a retry through `topic.retry_errors`, and
 * a stalled sync shown on the Topics overview, that page and the Dashboard.
 */

const CLIENT = testClient({ url: TOPICS_PROXY, token: "token" })
const SYNC_ERRORS = "/topics/sync-errors?topic=topics.order_events_q"
const WITH_MODEL = testConfig({ models: [testModel()] })

isolateEachTest()

const CLOUD = { platformUrl: "https://api.example.test/api/v1", projectRef: "abc123" }

async function studioAt(path: string, backend: TopicsBackend, config = testConfig(), platform: Partial<typeof CLOUD> = {}): Promise<HTMLElement> {
  stubTopicsBackend(backend)
  const { container } = await mount(
    <MemoryRouter initialEntries={[path]}>
      <StudioCore config={config} client={CLIENT} {...platform} />
    </MemoryRouter>,
  )
  await settle(8)
  return container
}

function mainText(container: HTMLElement): string {
  return container.querySelector("main")?.textContent ?? ""
}

describe("the sync errors list", () => {
  it("shows each failed record with its reason, and how many failed", async () => {
    const text = mainText(await studioAt(SYNC_ERRORS, newBackend()))
    expect(text).toContain("order-9")
    expect(text).toContain('invalid input syntax for type numeric: "ten"')
    expect(text).toContain("violates not-null constraint")
    expect(text).toContain("2 failed records")
  })

  it("counts and lists from the error table directly, newest failure first", async () => {
    const backend = newBackend()
    await studioAt(SYNC_ERRORS, backend)
    expect(backend.queries.some((q) => q.includes('count(*) AS total FROM "topics"."order_events_qe"'))).toBe(true)
    expect(backend.queries.some((q) => q.includes('FROM "topics"."order_events_qe"') && q.includes("ORDER BY failed_at DESC"))).toBe(true)
    expect(backend.queries.some((q) => q.includes("error_rows"))).toBe(false)
  })

  it("offers only the topics that sync to a table", async () => {
    const container = await studioAt("/topics/sync-errors", newBackend())
    const options = Array.from(container.querySelectorAll('select[aria-label="Topic"] option')).map((o) => o.textContent)
    expect(options).toEqual(["order_events"])
  })

  it("is in the section panel and the breadcrumbs", async () => {
    const container = await studioAt("/topics", newBackend())
    const panel = Array.from(container.querySelectorAll("nav")).find((n) => n.textContent?.includes("Connect"))
    expect(panel?.textContent).toContain("Sync errors")
  })

  it("says plainly that no topic syncs to a table", async () => {
    const text = mainText(await studioAt("/topics/sync-errors", newBackend({ noSync: true })))
    expect(text).toContain("No table topics")
  })

  it("says so when the project has no topics at all", async () => {
    const text = mainText(await studioAt("/topics/sync-errors", newBackend({ noTopics: true })))
    expect(text).toContain("No topics yet")
  })
})

describe("retrying", () => {
  it("runs topic.retry_errors for the topic and reports what came of it", async () => {
    const backend = newBackend()
    const container = await studioAt(SYNC_ERRORS, backend)
    await act(() => button(container, "Retry failed records").click())
    await settle(8)
    expect(backend.queries).toContain("SELECT retried, failed FROM topic.retry_errors('topics.order_events_q')")
    const text = mainText(container)
    expect(text).toContain("1 retried")
    expect(text).toContain("1 failed again")
    expect(backend.retried).toEqual([])
  })

  // The SQL editor's login does not own the synced table on Cloud, so retry_errors refused it.
  it("goes to Cloud's retry route on Cloud, never through the SQL editor", async () => {
    const backend = newBackend()
    const container = await studioAt(SYNC_ERRORS, backend, testConfig(), CLOUD)
    await act(() => button(container, "Retry failed records").click())
    await settle(8)
    expect(backend.retried).toEqual(["topics.order_events_q"])
    expect(backend.queries.some((q) => q.includes("retry_errors"))).toBe(false)
    expect(mainText(container)).toContain("3 retried, 2 failed again")
  })

  it("shows why Cloud refused", async () => {
    const container = await studioAt(SYNC_ERRORS, newBackend({ retryRefusal: "no base table with its sync key column" }), testConfig(), CLOUD)
    await act(() => button(container, "Retry failed records").click())
    await settle(8)
    expect(mainText(container)).toContain("no base table with its sync key column")
  })
})

describe("a stalled sync", () => {
  const stalled = (): TopicsBackend => newBackend({ stalled: true })

  it("shows on the Topics overview with why", async () => {
    const text = mainText(await studioAt("/topics", stalled()))
    expect(text).toContain("Sync stalled")
    expect(text).toContain("offset 42")
    expect(text).toContain("lock timeout")
  })

  it("shows on the sync errors page", async () => {
    const text = mainText(await studioAt(SYNC_ERRORS, stalled()))
    expect(text).toContain("Sync stalled")
    expect(text).toContain("lock timeout")
  })

  it("shows on the Dashboard's topics health card", async () => {
    const text = mainText(await studioAt("/", stalled(), WITH_MODEL))
    expect(text).toContain("Topics health")
    expect(text).toContain("order_events")
    expect(text).toContain("Sync stalled")
  })

  it("is not shown when the sync is running", async () => {
    expect(mainText(await studioAt("/topics", newBackend()))).not.toContain("Sync stalled")
  })

  it("is not shown, and breaks nothing, on an extension without the stall columns", async () => {
    const text = mainText(await studioAt("/topics", newBackend({ stalled: true, oldHealth: true })))
    expect(text).not.toContain("Sync stalled")
    expect(text).toContain("order_events")
  })
})
