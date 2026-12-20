// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest"
import React from "react"
import { MemoryRouter } from "react-router-dom"
import { StudioCore } from "../src/StudioCore.js"
import { getPageBreadcrumbs, getPageTitle } from "../src/components/Sidebar.js"
import { isolateEachTest, mount, settle, testClient, testConfig } from "./support.js"
import { TOPICS_PROXY, newBackend, stubTopicsBackend, type TopicsBackend } from "./topics-support.js"

/**
 * The Topics group: a rail entry after Realtime, a section panel, and three pages that read the
 * queue tables and pg_topics' own `topic` schema through the project's SQL proxy.
 */

const CLIENT = testClient({ url: TOPICS_PROXY, token: "token" })

isolateEachTest()

async function studioAt(path: string, backend: TopicsBackend = newBackend()): Promise<HTMLElement> {
  stubTopicsBackend(backend)
  const { container } = await mount(
    <MemoryRouter initialEntries={[path]}>
      <StudioCore config={testConfig()} client={CLIENT} />
    </MemoryRouter>,
  )
  await settle(8)
  return container
}

function mainText(container: HTMLElement): string {
  return container.querySelector("main")?.textContent ?? ""
}

function railLabels(container: HTMLElement): string[] {
  return Array.from(container.querySelectorAll('aside[aria-label="Studio navigation"] button'))
    .map((b) => b.getAttribute("aria-label") ?? "")
    .filter((label) => label !== "")
}

describe("the rail entry", () => {
  it("sits right after Realtime, in the group with Hooks, Webhooks and Scheduled Jobs", async () => {
    const labels = railLabels(await studioAt("/"))
    expect(labels.indexOf("Topics")).toBe(labels.indexOf("Realtime") + 1)
    expect(labels.indexOf("Webhooks")).toBe(labels.indexOf("Topics") + 1)
  })

  it("is titled and breadcrumbed like its siblings", () => {
    const config = testConfig()
    expect(getPageTitle("/topics", config)).toBe("Topics")
    expect(getPageBreadcrumbs("/topics", config)).toEqual(["Topics"])
    expect(getPageTitle("/topics/groups", config)).toBe("Groups")
    expect(getPageBreadcrumbs("/topics/events", config)).toEqual(["Topics", "Events"])
  })
})

describe("the section panel", () => {
  it("lists Overview, Events, Groups and Connect", async () => {
    const container = await studioAt("/topics")
    const panel = Array.from(container.querySelectorAll("nav")).find((n) => n.textContent?.includes("Connect"))
    expect(panel?.textContent).toContain("Overview")
    expect(panel?.textContent).toContain("Events")
    expect(panel?.textContent).toContain("Groups")
  })

  it("greys out Connect with the note, and leaves the rest clickable", async () => {
    const container = await studioAt("/topics")
    const connect = Array.from(container.querySelectorAll('[aria-disabled="true"]')).find((el) => el.textContent === "Connect")
    expect(connect?.getAttribute("title")).toBe("Kafka clients are coming soon")
    const panel = connect?.closest("nav")
    const buttons = Array.from(panel?.querySelectorAll("button") ?? []).map((b) => b.textContent)
    for (const label of ["Overview", "Events", "Groups"]) expect(buttons).toContain(label)
    expect(buttons).not.toContain("Connect")
  })

  it("marks Events, not Overview, on the events page", async () => {
    const container = await studioAt("/topics/events")
    const current = Array.from(container.querySelectorAll("button[aria-current=page]")).map((b) => b.textContent)
    expect(current).toContain("Events")
    expect(current).not.toContain("Overview")
  })
})

describe("Overview", () => {
  it("shows each topic's publish rate, backlog, oldest unread age and health", async () => {
    const text = mainText(await studioAt("/topics"))
    expect(text).toContain("order_events")
    expect(text).toContain("12/min")
    expect(text).toContain("40")
    expect(text).toContain("1h 2m")
    expect(text).toContain("audit_log")
    expect(text).toContain("The stamper is not listening")
  })

  it("marks a healthy topic ok", async () => {
    expect(mainText(await studioAt("/topics"))).toContain("ok")
  })

  it("says when health could not be read, rather than showing none", async () => {
    const backend = newBackend()
    stubTopicsBackend(backend)
    const real = globalThis.fetch
    vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
      const body = typeof init?.body === "string" ? init.body : ""
      if (body.includes("topic.health()")) return Response.json({ error: "permission denied for function health (SQLSTATE 42501)" }, { status: 403 })
      return real(url, init)
    })
    const { container } = await mount(
      <MemoryRouter initialEntries={["/topics"]}><StudioCore config={testConfig()} client={CLIENT} /></MemoryRouter>,
    )
    await settle(8)
    expect(mainText(container)).toContain("Health could not be read")
  })
})

describe("Events", () => {
  it("shows a topic's events as JSON with the filters", async () => {
    const container = await studioAt("/topics/events?topic=topics.order_events_q")
    const text = mainText(container)
    expect(text).toContain('"status": "paid"')
    expect(text).toContain("order-1")
    for (const label of ["Key", "Band", "From offset", "Since (UTC)"]) {
      expect(container.querySelector(`[aria-label="${label}"]`), label).toBeTruthy()
    }
  })

  it("shows each day partition with the date retention drops it", async () => {
    const text = mainText(await studioAt("/topics/events?topic=topics.order_events_q"))
    expect(text).toContain("order_events_q_p20261220000000")
    // The partition ends 21 Dec; retention is 7 days.
    expect(text).toContain("28 Dec 2026")
  })

  it("picks the first topic when none is named", async () => {
    const backend = newBackend()
    await studioAt("/topics/events", backend)
    expect(backend.queries.some((q) => q.includes('FROM "topics"."audit_log_q"'))).toBe(true)
  })
})

describe("Groups", () => {
  it("shows each group's position per band, lag, and who is reading", async () => {
    const text = mainText(await studioAt("/topics/groups"))
    expect(text).toContain("fulfilment")
    expect(text).toContain("band 0")
    expect(text).toContain("12")
    expect(text).toContain("40")
    expect(text).toContain("worker-7")
    expect(text).toContain("2 Kafka members")
  })
})

describe("with no topics", () => {
  it.each([
    ["pg_topics is not installed", { extensionMissing: true }],
    ["no topic is declared", { noTopics: true }],
  ])("shows how to declare one when %s", async (_name, over) => {
    for (const path of ["/topics", "/topics/events", "/topics/groups"]) {
      const text = mainText(await studioAt(path, newBackend(over)))
      expect(text, path).toContain("No topics yet")
      expect(text, path).toContain("Topic<")
    }
  })
})
