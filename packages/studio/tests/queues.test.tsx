// @vitest-environment jsdom
import { describe, expect, it } from "vitest"
import React from "react"
import { MemoryRouter } from "react-router-dom"
import { StudioCore } from "../src/StudioCore.js"
import { getPageBreadcrumbs, getPageTitle } from "../src/components/Sidebar.js"
import { button, click, findButton, isolateEachTest, mount, settle, testClient, testConfig, testModel } from "./support.js"
import { QUEUES_PROXY, newQueuesBackend, stubQueuesBackend, type QueuesBackend } from "./queues-support.js"

/**
 * The Queues group: a rail entry beside Topics, three pages, and the places a queue shows up outside
 * them (schema view, SQL runner, Dashboard, Scheduled Jobs).
 */

const CLIENT = testClient({ url: QUEUES_PROXY, token: "token" })
const WITH_MODEL = testConfig({ models: [testModel()] })

isolateEachTest()

async function studioAt(path: string, backend: QueuesBackend = newQueuesBackend(), config = testConfig()): Promise<HTMLElement> {
  stubQueuesBackend(backend)
  const { container } = await mount(
    <MemoryRouter initialEntries={[path]}>
      <StudioCore config={config} client={CLIENT} />
    </MemoryRouter>,
  )
  await settle(10)
  return container
}

const mainText = (container: HTMLElement): string => container.querySelector("main")?.textContent ?? ""

const dialog = (container: HTMLElement): HTMLElement => {
  const found = container.querySelector<HTMLElement>('[role="alertdialog"]')
  if (found === null) throw new Error("no confirmation is open")
  return found
}

const called = (backend: QueuesBackend, fn: string): unknown[] => backend.rpcs.filter((c) => c.fn === fn).map((c) => c.args)

describe("the navigation", () => {
  it("sits between Topics and Webhooks", async () => {
    const container = await studioAt("/")
    const labels = Array.from(container.querySelectorAll('aside[aria-label="Studio navigation"] button'))
      .map((b) => b.getAttribute("aria-label") ?? "").filter((label) => label !== "")
    expect(labels.indexOf("Queues")).toBe(labels.indexOf("Topics") + 1)
    expect(labels.indexOf("Webhooks")).toBe(labels.indexOf("Queues") + 1)
  })

  it("is titled and breadcrumbed", () => {
    const config = testConfig()
    expect(getPageTitle("/queues", config)).toBe("Queues")
    expect(getPageBreadcrumbs("/queues/dead-letters", config)).toEqual(["Queues", "Dead letters"])
  })

  it("lists Overview, Messages and Dead letters in the section panel", async () => {
    const container = await studioAt("/queues")
    const buttons = Array.from(container.querySelectorAll("nav button")).map((b) => b.textContent)
    for (const label of ["Overview", "Messages", "Dead letters"]) expect(buttons).toContain(label)
  })
})

describe("Overview", () => {
  it("shows each queue's counts, oldest waiting age, handler and last run", async () => {
    const text = mainText(await studioAt("/queues"))
    for (const part of ["send_welcome", "41", "1h 2m", "send-welcome", "ok", "resize", "no handler"]) expect(text).toContain(part)
  })

  it("asks queues.stats() in the queues schema, in the mode the server gives the role", async () => {
    const backend = newQueuesBackend()
    await studioAt("/queues", backend)
    expect(backend.rpcs.find((c) => c.fn === "stats")).toMatchObject({ profile: "queues", actingMode: null })
  })

  it("shows a refusal of stats() rather than no queues", async () => {
    const text = mainText(await studioAt("/queues", newQueuesBackend({ refuses: ["stats"] })))
    expect(text).toContain("permission denied for function stats")
    expect(text).not.toContain("No queues yet")
  })
})

describe("Messages", () => {
  it("shows each live message as JSON with its id, state and attempt", async () => {
    const text = mainText(await studioAt("/queues/messages?queue=send_welcome"))
    for (const part of ["2:418", "received", '"locale": "en"', "0:7", "waiting", "delayed", "Page 1 of 2 (44)"]) expect(text).toContain(part)
  })

  it("reads a page of the first queue when none is named", async () => {
    const backend = newQueuesBackend()
    await studioAt("/queues/messages", backend)
    const read = backend.queries.find((q) => q.includes("FROM topic.scheduled s"))
    expect(read).toContain('"queues"."send_welcome_q"')
    expect(read).toContain("LIMIT 25 OFFSET 0")
  })

  it.each(["messages", "dead-letters"])("says so on %s when this role cannot read the queue", async (page) => {
    const backend = newQueuesBackend({ unreadable: true })
    const text = mainText(await studioAt(`/queues/${page}`, backend))
    expect(text).toContain("cannot read this queue's share group")
    expect(backend.queries.some((q) => q.includes("FROM topic.scheduled s") || q.includes("FROM topic.share_dead d"))).toBe(false)
  })
})

describe("Dead letters", () => {
  const PATH = "/queues/dead-letters?queue=send_welcome"

  it("shows the message, reason, attempts and time", async () => {
    const text = mainText(await studioAt(PATH))
    for (const part of ['"userId": "d-1"', "bad address", "delivery limit reached", "2026-12-27 08:00:00+00"]) expect(text).toContain(part)
  })

  it("requeues one", async () => {
    const backend = newQueuesBackend()
    const container = await studioAt(PATH, backend)
    await click(button(container, "Requeue 1:5"), 10)
    expect(called(backend, "requeue")).toEqual([{ queue: "send_welcome", id: "1:5" }])
    expect(mainText(container)).not.toContain("bad address")
  })

  it("offers no requeue for a message whose row is gone", async () => {
    const container = await studioAt(PATH)
    expect(findButton(container, "Requeue 3:9")).toBeUndefined()
  })

  it("asks before deleting one, stating the count", async () => {
    const backend = newQueuesBackend()
    const container = await studioAt(PATH, backend)
    await click(button(container, "Delete 1:5"))
    expect(dialog(container).textContent).toContain("Delete 1 dead letter from send_welcome?")
    await click(button(dialog(container), "Cancel"))
    expect(called(backend, "delete_dead")).toEqual([])
    await click(button(container, "Delete 1:5"))
    await click(button(dialog(container), "Delete 1 dead letter"), 10)
    expect(called(backend, "delete_dead")).toEqual([{ queue: "send_welcome", ids: ["1:5"] }])
  })

  it("asks before deleting all, stating the count, and deletes those", async () => {
    const backend = newQueuesBackend()
    const container = await studioAt(PATH, backend)
    await click(button(container, "Delete all"))
    expect(dialog(container).textContent).toContain("Delete 3 dead letters from send_welcome?")
    await click(button(dialog(container), "Delete 3 dead letters"), 10)
    expect(called(backend, "delete_dead")).toEqual([{ queue: "send_welcome", ids: ["1:5", "1:6", "3:9"] }])
    expect(mainText(container)).toContain("3 dead letters deleted")
  })

  it("asks before requeueing all, and requeues the ones that still have a message", async () => {
    const backend = newQueuesBackend()
    const container = await studioAt(PATH, backend)
    await click(button(container, "Requeue all"))
    expect(dialog(container).textContent).toContain("Requeue 3 dead letters on send_welcome?")
    await click(button(dialog(container), "Requeue 3 dead letters"), 12)
    expect(called(backend, "requeue")).toEqual([{ queue: "send_welcome", id: "1:5" }, { queue: "send_welcome", id: "1:6" }])
    expect(mainText(container)).toContain("2 dead letters requeued. 1 dead letter had no message left to send and stayed.")
  })

  it("shows a refused action", async () => {
    const container = await studioAt(PATH, newQueuesBackend({ refuses: ["requeue"] }))
    await click(button(container, "Requeue 1:5"), 10)
    expect(mainText(container)).toContain("permission denied for function requeue")
  })

  it("offers no action to a role that reads only", async () => {
    const container = await studioAt(PATH, newQueuesBackend({ permissions: { read: true, write: false, sqlEditor: true } }))
    expect(mainText(container)).toContain("bad address")
    for (const label of ["Requeue all", "Delete all", "Requeue 1:5", "Delete 1:5"]) expect(findButton(container, label)).toBeUndefined()
  })
})

describe("with no queues", () => {
  it.each([
    ["the database has no queues schema", { noSchema: true }],
    ["no queue is declared, or pg_topics is absent", { noQueues: true }],
  ])("shows how to declare one when %s", async (_name, over) => {
    for (const path of ["/queues", "/queues/messages", "/queues/dead-letters"]) {
      const text = mainText(await studioAt(path, newQueuesBackend(over)))
      expect(text, path).toContain("No queues yet")
      expect(text, path).toContain('Queue<"send-welcome"')
      expect(text, path).not.toContain("does not exist")
    }
  })

  it("asks only for queues whose pg_topics tables are there", async () => {
    const backend = newQueuesBackend()
    await studioAt("/queues", backend)
    expect(backend.queries.find((q) => q.includes("FROM queues.config"))).toContain("to_regclass('topic.share_records') IS NOT NULL")
  })
})

describe("outside the Queues pages", () => {
  it("lists queues in the schema view", async () => {
    const text = mainText(await studioAt("/database/overview"))
    expect(text).toContain("send_welcome")
    expect(text).toContain("4 partitions")
  })

  it("reads the queues schema for SQL completion", async () => {
    const backend = newQueuesBackend()
    await studioAt("/database/sql", backend)
    expect(backend.introspected).toContain("queues")
  })

  it("shows the queues card on the Dashboard", async () => {
    const text = mainText(await studioAt("/", newQueuesBackend(), WITH_MODEL))
    expect(text).toContain("Queues")
    expect(text).toContain("3 dead")
  })

  it("hides the card with no queues schema", async () => {
    expect(mainText(await studioAt("/", newQueuesBackend({ noSchema: true }), WITH_MODEL))).not.toContain("3 dead")
  })

  it("lists queue handlers on Scheduled Jobs, with each run's counts", async () => {
    const container = await studioAt("/jobs")
    expect(mainText(container)).toContain("queue:send_welcome")
    await click(button(container, "History"), 8)
    expect(mainText(container)).toContain("3 messages: 2 acked, 1 retried, 0 dead")
  })

  it("opens a handler's history from the Overview's link", async () => {
    const text = mainText(await studioAt("/jobs?job=queue%3Asend_welcome"))
    expect(text).toContain("2 acked")
  })
})
