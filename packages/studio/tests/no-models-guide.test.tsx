// @vitest-environment jsdom
import React from "react"
import { MemoryRouter } from "react-router-dom"
import { describe, expect, it, vi } from "vitest"
import { AdminClientContext } from "../src/hooks/useAdminClient.js"
import { AdminConfigContext } from "../src/hooks/useAdminConfig.js"
import { LocaleContext } from "../src/hooks/useLocale.js"
import { NoModelsGuideContext } from "../src/hooks/useNoModelsGuide.js"
import type { NoModelsGuideProps } from "../src/types.js"
import { Dashboard } from "../src/views/Dashboard.js"
import { act, isolateEachTest, mount, settle, testClient, testConfig, testModel, type Mounted } from "./support.js"

/**
 * A project with no models has nothing for the Dashboard to count or list: it used to mount the
 * full grid, fire reads that failed, and show an empty Quick Actions card and dashes. It now shows
 * the host's guide, or Studio's push fallback, and sends no requests of its own. When the first
 * push fills the config the normal dashboard mounts without a hook-order crash.
 */

isolateEachTest()

const CLIENT = testClient({ url: "http://localhost:8000/studio/proxy", token: "token" })
const LOCALE = { currentLocale: "en", setLocale: () => undefined, locales: [], defaultLocale: "en" }

function Providers({ config, guide, children }: {
  config: ReturnType<typeof testConfig>
  guide?: React.ComponentType<NoModelsGuideProps>
  children: React.ReactElement
}): React.ReactElement {
  return (
    <MemoryRouter>
      <AdminConfigContext.Provider value={config}>
        <AdminClientContext.Provider value={CLIENT}>
          <LocaleContext.Provider value={LOCALE}>
            <NoModelsGuideContext.Provider value={guide ?? null}>{children}</NoModelsGuideContext.Provider>
          </LocaleContext.Provider>
        </AdminClientContext.Provider>
      </AdminConfigContext.Provider>
    </MemoryRouter>
  )
}

describe("the Dashboard of a project with no models", () => {
  it("renders Studio's push fallback and fires no requests", async () => {
    const fetchSpy = vi.fn(async () => { throw new Error("the zero-model dashboard must not fetch") })
    vi.stubGlobal("fetch", fetchSpy)
    const { container } = await mount(
      <Providers config={testConfig()}>
        <Dashboard />
      </Providers>,
    )
    await settle()
    expect(container.textContent).toContain("No models defined yet.")
    expect(container.textContent).toContain("supatype push")
    expect(container.textContent).not.toContain("Quick Actions")
    expect(container.textContent).not.toContain("Total Users")
    expect(fetchSpy).not.toHaveBeenCalled()
  })

  it("renders the host guide with the dashboard surface instead of the built-in cards", async () => {
    const seen: string[] = []
    function Guide({ surface }: NoModelsGuideProps): React.ReactElement {
      seen.push(surface)
      return <p data-guide={surface}>Push your schema to create models</p>
    }
    const { container } = await mount(
      <Providers config={testConfig()} guide={Guide}>
        <Dashboard />
      </Providers>,
    )
    expect(seen).toEqual(["dashboard"])
    expect(container.textContent).toContain("Push your schema to create models")
    expect(container.textContent).not.toContain("Quick Actions")
  })

  it("mounts the normal dashboard when the first push adds a model", async () => {
    vi.stubGlobal("fetch", async (input: RequestInfo | URL) => {
      const url = input instanceof Request ? input.url : String(input)
      return url.includes("/dashboard_views") ? Response.json([]) : Response.json({ role: "admin", permissions: { write: true } })
    })
    const view: Mounted = await mount(
      <Providers config={testConfig()}>
        <Dashboard />
      </Providers>,
    )
    await settle()
    expect(view.container.textContent).toContain("No models defined yet.")

    await act(async () => {
      view.root.render(
        <Providers config={testConfig({ models: [testModel()] })}>
          <Dashboard />
        </Providers>,
      )
    })
    await settle()
    expect(view.container.textContent).not.toContain("No models defined yet.")
    expect(view.container.textContent).toContain("Edit dashboard")
  })
})
