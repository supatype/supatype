// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest"
import React from "react"
import { MemoryRouter } from "react-router-dom"
import { AdminClientContext } from "../src/hooks/useAdminClient.js"
import { AdminConfigContext } from "../src/hooks/useAdminConfig.js"
import { ExtensionRoutesContext } from "../src/hooks/useExtensionRoutes.js"
import { Settings } from "../src/views/Settings.js"
import { button, click, isolateEachTest, mount, settle, testClient, testConfig } from "./support.js"

/**
 * The GitHub connection is built on Cloud, in the project settings page the host serves at
 * /cloud/settings. The Integrations tab still called it coming soon. It now links there, and a
 * Studio whose host has no such page shows no GitHub card.
 */

isolateEachTest()

const CLIENT = testClient({ url: "http://localhost:8000/studio/proxy", token: "t" })

async function openIntegrations(served: readonly string[]): Promise<HTMLElement> {
  vi.stubGlobal("fetch", async () => Response.json({}))
  const { container } = await mount(
    <MemoryRouter>
      <ExtensionRoutesContext.Provider value={new Set(served)}>
        <AdminConfigContext.Provider value={testConfig()}>
          <AdminClientContext.Provider value={CLIENT}><Settings /></AdminClientContext.Provider>
        </AdminConfigContext.Provider>
      </ExtensionRoutesContext.Provider>
    </MemoryRouter>,
  )
  await settle()
  await click(button(container, "Integrations"))
  return container
}

const cardOf = (container: HTMLElement, name: string): Element | null | undefined =>
  Array.from(container.querySelectorAll("h3")).find((h) => h.textContent === name)?.closest('[data-ui="card"]')

describe("Settings > Integrations", () => {
  it("links GitHub to the host's project settings where the host serves them", async () => {
    const card = cardOf(await openIntegrations(["cloud/settings"]), "GitHub")
    expect(card?.querySelector("a")?.getAttribute("href")).toBe("/cloud/settings")
    expect(card?.textContent).not.toContain("Coming soon")
  })

  it("shows no GitHub card where the host has no project settings page", async () => {
    const container = await openIntegrations([])
    expect(cardOf(container, "Vercel")).toBeTruthy()
    expect(container.textContent).not.toContain("GitHub")
  })

  it("still marks Vercel as coming soon", async () => {
    const card = cardOf(await openIntegrations(["cloud/settings"]), "Vercel")
    expect(card?.textContent).toContain("Coming soon")
    expect(card?.querySelector("button")?.disabled).toBe(true)
  })
})
