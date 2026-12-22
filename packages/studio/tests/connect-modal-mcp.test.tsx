// @vitest-environment jsdom
import React, { act } from "react"
import { createRoot, type Root } from "react-dom/client"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { ConnectModal } from "../src/components/ConnectModal.js"
import { AdminClientContext } from "../src/hooks/useAdminClient.js"
import { AdminConfigContext } from "../src/hooks/useAdminConfig.js"
import { ConnectionCtx } from "../src/hooks/useConnection.js"
import { testClient, testConfig } from "./support.js"

/**
 * The Connect panel's two MCP tabs. A project runs two MCP servers that must not be confused: the
 * Studio MCP at `/mcp` is for the project's team, and the app MCP at `/mcp/v1` is for the app's own
 * users. A token for one is refused by the other, so a snippet carrying the wrong address is a
 * snippet that fails when pasted. The tab used to say the Studio MCP did not exist and hand out
 * nothing; it ships now, so it hands out what works.
 */

const CLIENT = testClient({ url: "http://localhost:8000/studio/proxy", token: "t" })
const CONFIG = testConfig()
const API = "https://api.acme.com"

let container: HTMLDivElement
let root: Root

beforeEach(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true
  // The Direct tab asks the server for the connection details; this suite is not about them.
  vi.stubGlobal("fetch", async () => Response.json({ direct: null, pooler: null }))
  container = document.createElement("div")
  document.body.appendChild(container)
  root = createRoot(container)
})

afterEach(() => {
  act(() => root.unmount())
  container.remove()
  vi.unstubAllGlobals()
})

/** The panel portals out of the container, so every query runs against the document. */
function openPanel(): void {
  act(() => {
    root.render(
      <AdminClientContext.Provider value={CLIENT}>
        <AdminConfigContext.Provider value={CONFIG}>
          <ConnectionCtx.Provider value={{ apiUrl: API, anonKey: "anon" }}>
            <ConnectModal open onClose={() => undefined} />
          </ConnectionCtx.Provider>
        </AdminConfigContext.Provider>
      </AdminClientContext.Provider>,
    )
  })
}

function tab(label: string): HTMLButtonElement {
  const found = Array.from(document.body.querySelectorAll("button")).find(
    b => b.textContent?.includes(label),
  )
  if (!found) throw new Error(`no tab button labelled ${label}`)
  return found as HTMLButtonElement
}

const panelText = (): string => document.body.textContent ?? ""

describe("the Studio MCP tab", () => {
  it("is labelled as the Studio MCP and no longer says it is not shipped", () => {
    openPanel()
    expect(tab("Studio MCP").textContent).not.toContain("Soon")
    act(() => tab("Studio MCP").click())
    expect(panelText()).not.toContain("Not available yet")
  })

  it("hands out the Claude Code and Cursor snippets for /mcp, and nothing for /mcp/v1", () => {
    openPanel()
    act(() => tab("Studio MCP").click())

    expect(panelText()).toContain(`claude mcp add --transport http myproject ${API}/mcp`)
    expect(panelText()).toContain('"url": "https://api.acme.com/mcp"')
    expect(panelText()).not.toContain("/mcp/v1")
    expect(panelText()).not.toContain("@supatype/mcp")
    expect(panelText()).not.toContain("SUPATYPE_SERVICE_KEY")
  })

  it("points the project's own users to the other tab", () => {
    openPanel()
    act(() => tab("Studio MCP").click())
    expect(panelText()).toContain("Your users")
  })
})

describe("the Your users tab", () => {
  it("hands out Claude Code, Cursor and Claude Desktop snippets for /mcp/v1", () => {
    openPanel()
    act(() => tab("Your users").click())

    const text = panelText()
    expect(text).toContain(`claude mcp add --transport http myapp ${API}/mcp/v1`)
    expect(text).toContain('"url": "https://api.acme.com/mcp/v1"')
    expect(text).toContain("mcp-remote")
    expect(text).toContain("Claude Desktop")
  })

  it("never carries the Studio MCP's address", () => {
    openPanel()
    act(() => tab("Your users").click())
    expect(panelText()).not.toMatch(/https:\/\/api\.acme\.com\/mcp(?!\/v1)/)
  })

  it("says what turns it on, and where to manage it", () => {
    openPanel()
    act(() => tab("Your users").click())
    expect(panelText()).toContain("mcp.app.enabled")
    expect(panelText()).toContain("App MCP")
  })
})

describe("the tab tiles", () => {
  it("keeps the Recommended badge visible and opaque on every tab", () => {
    openPanel()
    const badge = tab("SDK").querySelector("[data-ui='badge']")
    expect(badge?.textContent).toBe("Recommended")
    expect(badge?.className.split(/\s+/).some((c) => /^(bg|text|border|ring|opacity)-.+\/\d+$/.test(c))).toBe(false)
    expect(tab("SDK").querySelector(".opacity-0")).toBeNull()
    act(() => tab("Studio MCP").click())
    expect(tab("SDK").querySelector("[data-ui='badge']")?.textContent).toBe("Recommended")
    expect(tab("SDK").querySelector(".opacity-0")).toBeNull()
  })
})
