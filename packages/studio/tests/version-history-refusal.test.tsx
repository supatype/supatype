// @vitest-environment jsdom
import React from "react"
import { MemoryRouter } from "react-router-dom"
import { describe, expect, it, vi } from "vitest"
import { AdminClientContext } from "../src/hooks/useAdminClient.js"
import { LocaleContext } from "../src/hooks/useLocale.js"
import { VersionHistory } from "../src/views/VersionHistory.js"
import { act, button, isolateEachTest, mount, settle, testClient, testField, testModel } from "./support.js"

/** A publish refused from the history page is worded as a refused save is, not shown as it came. */

const MODEL = testModel({
  fields: [testField({ name: "title" })],
  versions: { drafts: true, keep: 20, versionsTable: "posts_versions", localizedColumns: [] },
})
const VERSION = {
  id: "v1", record_id: "r1", version: 1, status: "draft", created_at: "2026-10-10T10:00:00Z",
  created_by: null, data: { title: "A" }, published_locales: {}, scheduled_locales: {},
}

isolateEachTest()

async function publishRefusedWith(body: Record<string, unknown>): Promise<HTMLElement> {
  vi.stubGlobal("fetch", async (input: string) => (
    input.includes("/rpc/publish") ? Response.json(body, { status: 400 }) : Response.json([VERSION])
  ))
  const { container } = await mount(
    <MemoryRouter>
      <AdminClientContext.Provider value={testClient({ url: "http://localhost:8000/studio/proxy", token: "t" })}>
        <LocaleContext.Provider value={{ currentLocale: "en", setLocale: () => undefined, locales: [], defaultLocale: "en" }}>
          <VersionHistory model={MODEL} recordId="r1" onNavigate={() => undefined} />
        </LocaleContext.Provider>
      </AdminClientContext.Provider>
    </MemoryRouter>,
  )
  await settle()
  await act(async () => button(container, "Publish this version").click())
  await settle()
  return container
}

const banner = (container: HTMLElement): string | null | undefined =>
  container.querySelector('[data-ui="error-banner-message"]')?.textContent

describe("a refused publish on the history page", () => {
  it("keeps raw database text behind Details", async () => {
    const container = await publishRefusedWith({ code: "40001", message: "could not serialize access" })
    expect(banner(container)).toBe("The database refused this change.")
    expect(container.querySelector('[data-ui="error-banner"] details')?.textContent).toContain("could not serialize access")
  })

  it("says a hook's own words", async () => {
    const container = await publishRefusedWith({ message: "Add a price first" })
    expect(banner(container)).toBe("Add a price first")
  })
})
