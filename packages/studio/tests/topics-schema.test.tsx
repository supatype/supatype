// @vitest-environment jsdom
import { describe, expect, it } from "vitest"
import React from "react"
import { MemoryRouter } from "react-router-dom"
import { StudioCore } from "../src/StudioCore.js"
import { isolateEachTest, mount, settle, testClient, testConfig, testModel } from "./support.js"
import { TOPICS_PROXY, newBackend, stubTopicsBackend, type TopicsBackend } from "./topics-support.js"

/**
 * Where topics show up outside their own pages: the schema view beside the models, the SQL runner's
 * completion, and the Dashboard's health card. The `topics` schema itself is listed by the server's
 * `schemas` catalogue query; these pin what Studio does with what it is given.
 */

const CLIENT = testClient({ url: TOPICS_PROXY, token: "token" })

isolateEachTest()

async function studioAt(path: string, backend: TopicsBackend, config = testConfig()): Promise<HTMLElement> {
  stubTopicsBackend(backend)
  const { container } = await mount(
    <MemoryRouter initialEntries={[path]}>
      <StudioCore config={config} client={CLIENT} />
    </MemoryRouter>,
  )
  await settle(8)
  return container
}

function mainText(container: HTMLElement): string {
  return container.querySelector("main")?.textContent ?? ""
}

describe("the schema view", () => {
  it("lists topics beside the tables, when the project has them", async () => {
    const text = mainText(await studioAt("/database/overview", newBackend({ schemas: ["public", "topics"] })))
    expect(text).toContain("Topics")
    expect(text).toContain("order_events")
    expect(text).toContain("4 bands")
  })

  it("shows no topics section for a project with none", async () => {
    const text = mainText(await studioAt("/database/overview", newBackend({ noTopics: true })))
    expect(text).not.toContain("4 bands")
  })
})

describe("the SQL runner", () => {
  it("reads the topics schema for completion, with public and auth", async () => {
    const backend = newBackend({ schemas: ["public", "topics"] })
    await studioAt("/database/sql", backend)
    expect(backend.introspected).toEqual(expect.arrayContaining(["public", "auth", "topics"]))
  })
})

describe("the Dashboard's topics health card", () => {
  // The health card sits in the normal Dashboard grid, which a project with no models now replaces
  // with the zero-model guide instead.
  const WITH_MODEL = testConfig({ models: [testModel()] })

  it("lists the topics that are not ok, with why", async () => {
    const text = mainText(await studioAt("/", newBackend(), WITH_MODEL))
    expect(text).toContain("Topics health")
    expect(text).toContain("audit_log")
    expect(text).toContain("The stamper is not listening")
    expect(text).not.toContain("order_events")
  })

  it("is hidden when the project has no topics", async () => {
    expect(mainText(await studioAt("/", newBackend({ noTopics: true }), WITH_MODEL))).not.toContain("Topics health")
  })

  it("is hidden when pg_topics is not installed", async () => {
    expect(mainText(await studioAt("/", newBackend({ extensionMissing: true }), WITH_MODEL))).not.toContain("Topics health")
  })
})
