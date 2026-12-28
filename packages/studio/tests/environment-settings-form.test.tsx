// @vitest-environment jsdom
import React from "react"
import { describe, expect, it } from "vitest"
import { EnvironmentSettings } from "../src/components/settings/EnvironmentSettings.js"
import type {
  EnvironmentSettingsApi,
  EnvironmentSettingsSnapshot,
  SettingValue,
  SettingsSection,
} from "../src/lib/environment-settings.js"
import { entry, makeSnapshot } from "./environment-settings-fixture.js"
import { act, button, elementOf, findButton, isolateEachTest, mount, settle } from "./support.js"

/**
 * The shared environment settings forms: source badges, locked and unlocked editing, the owner
 * unlock warning, draft/save validation and the calls each action makes through the host API.
 */

isolateEachTest()

interface Call {
  method: "list" | "get" | "update" | "unlock"
  section?: SettingsSection
  key?: string
  value?: SettingValue
}

interface ApiScript {
  list?: (attempt: number) => Promise<EnvironmentSettingsSnapshot>
  update?: (
    snapshot: EnvironmentSettingsSnapshot,
    section: SettingsSection,
    key: string,
    value: SettingValue,
  ) => Promise<EnvironmentSettingsSnapshot>
  unlock?: (
    snapshot: EnvironmentSettingsSnapshot,
    section: SettingsSection,
    key: string,
  ) => Promise<EnvironmentSettingsSnapshot>
}

function fakeApi(initial: EnvironmentSettingsSnapshot, script: ApiScript = {}): {
  api: EnvironmentSettingsApi
  calls: Call[]
} {
  let current = initial
  let attempts = 0
  const calls: Call[] = []
  const api: EnvironmentSettingsApi = {
    async list() {
      calls.push({ method: "list" })
      if (script.list !== undefined) return script.list(attempts++)
      return current
    },
    async get(section, key) {
      calls.push({ method: "get", section, key })
      return entry<SettingValue>(null)
    },
    async update(section, key, value) {
      calls.push({ method: "update", section, key, value })
      if (script.update !== undefined) current = await script.update(current, section, key, value)
      return current
    },
    async unlock(section, key) {
      calls.push({ method: "unlock", section, key })
      if (script.unlock !== undefined) current = await script.unlock(current, section, key)
      return current
    },
  }
  return { api, calls }
}

async function show(
  initial = makeSnapshot(),
  script: ApiScript = {},
  props: { canEdit?: boolean; canUnlock?: boolean } = {},
): Promise<{ container: HTMLElement; calls: Call[] }> {
  const { api, calls } = fakeApi(initial, script)
  const { container } = await mount(
    <EnvironmentSettings
      api={api}
      canEdit={props.canEdit ?? true}
      canUnlock={props.canUnlock ?? true}
    />,
  )
  await settle()
  return { container, calls }
}

async function setInput(container: HTMLElement, ariaLabel: string, value: string): Promise<void> {
  const input = elementOf(container, `input[aria-label="${ariaLabel}"]`, HTMLInputElement)
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set
  await act(async () => {
    setter?.call(input, value)
    input.dispatchEvent(new Event("input", { bubbles: true }))
  })
}

describe("source badges", () => {
  it("shows Config file, Studio, MCP and Default on their keys", async () => {
    const snapshot = makeSnapshot({
      appMcp: {
        enabled: entry(false, { source: "config", locked: true, configValue: false }),
        name: entry<string | null>("Acme", { source: "studio" }),
        instructions: entry<string | null>("Be brief", { source: "mcp" }),
        consentUrl: entry<string | null>(null, { source: "default" }),
      },
    })
    const { container } = await show(snapshot)
    const badges = [...container.querySelectorAll('[data-ui="badge"]')].map((badge) => badge.textContent)
    expect(badges).toContain("Config file")
    expect(badges).toContain("Studio")
    expect(badges).toContain("MCP")
    expect(badges).toContain("Default")
    expect(container.textContent).toContain("production")
  })
})

describe("locked and unlocked editing", () => {
  it("keeps a config-owned key read-only and offers the owner an unlock warning", async () => {
    const locked = makeSnapshot({
      appMcp: { enabled: entry(true, { source: "config", locked: true, configValue: true }) },
    })
    const unlocked = makeSnapshot({
      appMcp: {
        enabled: entry(true, { source: "config", locked: false, unlocked: true, configValue: true }),
      },
    })
    const { container, calls } = await show(locked, { unlock: async () => unlocked })
    const toggle = elementOf(container, 'button[aria-label="App MCP enabled"]', HTMLButtonElement)
    expect(toggle.disabled).toBe(true)
    expect(container.textContent).toContain("Read-only while supatype.config.ts sets this key.")

    await act(() => { button(container, "Unlock").click() })
    expect(container.textContent).toContain("Unlock Enabled?")
    expect(container.textContent).toContain("The unlock is recorded in the audit log")
    await act(() => { button(container, "Cancel").click() })
    expect(calls.some((call) => call.method === "unlock")).toBe(false)

    await act(() => { button(container, "Unlock").click() })
    await act(() => { button(container, "Unlock setting").click() })
    await settle()
    expect(calls.filter((call) => call.method === "unlock")).toEqual([
      { method: "unlock", section: "appMcp", key: "enabled" },
    ])
    expect(toggle.disabled).toBe(false)
    expect(container.textContent).toContain("Config file still sets On.")
  })

  it("keeps a config-owned text key read-only", async () => {
    const snapshot = makeSnapshot({
      appMcp: { name: entry<string | null>("From config", { source: "config", locked: true, configValue: "From config" }) },
    })
    const { container } = await show(snapshot)
    const input = elementOf(container, 'input[aria-label="App MCP name"]', HTMLInputElement)
    expect(input.readOnly).toBe(true)
    expect(input.value).toBe("From config")
  })

  it("tells a non-owner that only the owner can unlock a locked key", async () => {
    const snapshot = makeSnapshot({
      appMcp: { enabled: entry(true, { source: "config", locked: true, configValue: true }) },
    })
    const { container } = await show(snapshot, {}, { canUnlock: false })
    expect(findButton(container, "Unlock")).toBeUndefined()
    expect(container.textContent).toContain("Only the project owner can unlock it.")
  })

  it("lets an unlocked config-owned override be edited and shows the config value beside it", async () => {
    const snapshot = makeSnapshot({
      appMcp: {
        name: entry<string | null>("Studio name", {
          source: "studio",
          locked: false,
          unlocked: true,
          configValue: "Config name",
        }),
      },
    })
    const { container } = await show(snapshot)
    const input = elementOf(container, 'input[aria-label="App MCP name"]', HTMLInputElement)
    expect(input.readOnly).toBe(false)
    expect(input.value).toBe("Studio name")
    expect(container.textContent).toContain("Config file still sets Config name.")
    expect(container.textContent).toContain("Unlocked")
  })

  it("renders settings read-only when the role cannot edit", async () => {
    const snapshot = makeSnapshot({ appMcp: { name: entry<string | null>("Acme", { source: "studio" }) } })
    const { container } = await show(snapshot, {}, { canEdit: false })
    expect(elementOf(container, 'input[aria-label="App MCP name"]', HTMLInputElement).readOnly).toBe(true)
    expect(button(container, "Save app MCP").disabled).toBe(true)
    expect(button(container, "Save publishing").disabled).toBe(true)
    expect(button(container, "Save realtime").disabled).toBe(true)
    expect(container.textContent).toContain("Your Studio role can view these settings but cannot change them.")
  })
})

describe("draft, validation and save", () => {
  it("shows a validation error and sends nothing until the recheck interval is valid", async () => {
    const initial = makeSnapshot()
    const saved = makeSnapshot({ realtime: { recheckSeconds: entry(600, { source: "studio" }) } })
    const { container, calls } = await show(initial, { update: async () => saved })

    await setInput(container, "Recheck interval in seconds", "0")
    await act(() => { button(container, "Save realtime").click() })
    await settle()
    expect(container.textContent).toContain("Recheck interval must be a whole number from 1 to 86400.")
    expect(calls.some((call) => call.method === "update")).toBe(false)

    await setInput(container, "Recheck interval in seconds", "600")
    expect(container.textContent).not.toContain("Recheck interval must be a whole number from 1 to 86400.")
    await act(() => { button(container, "Save realtime").click() })
    await settle()
    expect(calls.filter((call) => call.method === "update")).toEqual([
      { method: "update", section: "realtime", key: "recheckSeconds", value: 600 },
    ])
    expect(container.textContent).toContain("Saved")
    expect(button(container, "Save realtime").disabled).toBe(true)
  })

  it("refuses a consent URL that is not http or https", async () => {
    const { container, calls } = await show(makeSnapshot())
    await setInput(container, "Approval page URL", "ftp://acme.test/consent")
    await act(() => { button(container, "Save app MCP").click() })
    await settle()
    expect(container.textContent).toContain("Approval page URL must be an absolute http(s) address.")
    expect(calls.some((call) => call.method === "update")).toBe(false)
  })

  it("shows the server's save refusal without losing the draft", async () => {
    const { container, calls } = await show(makeSnapshot(), {
      update: async () => {
        throw new Error("config_locked: Setting is owned by supatype.config.ts")
      },
    })
    await setInput(container, "Recheck interval in seconds", "600")
    await act(() => { button(container, "Save realtime").click() })
    await settle()
    expect(calls.filter((call) => call.method === "update")).toHaveLength(1)
    expect(container.textContent).toContain("config_locked: Setting is owned by supatype.config.ts")
    expect(elementOf(container, 'input[aria-label="Recheck interval in seconds"]', HTMLInputElement).value).toBe("600")
  })
})

describe("load and unlock errors", () => {
  it("shows a load failure and recovers on Retry", async () => {
    const initial = makeSnapshot()
    const { container, calls } = await show(initial, {
      list: async (attempt) => {
        if (attempt === 0) throw new Error("settings unavailable")
        return initial
      },
    })
    expect(container.textContent).toContain("Failed to load settings: settings unavailable")
    expect(findButton(container, "Save app MCP")).toBeUndefined()
    await act(() => { button(container, "Retry").click() })
    await settle()
    expect(calls.filter((call) => call.method === "list")).toHaveLength(2)
    expect(findButton(container, "Save app MCP")).toBeDefined()
  })

  it("shows an unlock refusal from the server", async () => {
    const locked = makeSnapshot({
      appMcp: { enabled: entry(true, { source: "config", locked: true, configValue: true }) },
    })
    const { container, calls } = await show(locked, {
      unlock: async () => {
        throw new Error("owner_required: Only the project owner can unlock a setting")
      },
    })
    await act(() => { button(container, "Unlock").click() })
    await act(() => { button(container, "Unlock setting").click() })
    await settle()
    expect(calls.filter((call) => call.method === "unlock")).toHaveLength(1)
    expect(container.textContent).toContain("owner_required: Only the project owner can unlock a setting")
    expect(elementOf(container, 'button[aria-label="App MCP enabled"]', HTMLButtonElement).disabled).toBe(true)
  })
})

describe("the hosted site card", () => {
  const LABEL = "Sites that may embed this one, one per line"
  const listOf = (container: HTMLElement): HTMLTextAreaElement =>
    elementOf(container, `textarea[aria-label="${LABEL}"]`, HTMLTextAreaElement)

  async function setList(container: HTMLElement, value: string): Promise<void> {
    const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")?.set
    await act(async () => {
      setter?.call(listOf(container), value)
      listOf(container).dispatchEvent(new Event("input", { bubbles: true }))
    })
  }

  it("is left out for a host that does not have the setting", async () => {
    const { container } = await show(makeSnapshot())
    expect(findButton(container, "Save hosted site")).toBeUndefined()
  })

  it("saves the list, one origin per line", async () => {
    const saved = makeSnapshot({ site: { frameAncestors: entry(["https://a.example", "https://b.example"], { source: "studio" }) } })
    const { container, calls } = await show(makeSnapshot({ site: {} }), { update: async () => saved })
    expect(listOf(container).value).toBe("")
    await setList(container, "https://A.example/\nhttps://b.example\n")
    await act(() => { button(container, "Save hosted site").click() })
    await settle()
    expect(calls.filter((call) => call.method === "update")).toEqual([
      { method: "update", section: "site", key: "frameAncestors", value: ["https://a.example", "https://b.example"] },
    ])
    expect(container.textContent).toContain("Saved")
    expect(button(container, "Save hosted site").disabled).toBe(true)
  })

  it("names the entry that is not an origin and sends nothing", async () => {
    const { container, calls } = await show(makeSnapshot({ site: {} }))
    await setList(container, "https://a.example/page")
    await act(() => { button(container, "Save hosted site").click() })
    await settle()
    expect(container.textContent).toContain('"https://a.example/page" is not an origin.')
    expect(calls.some((call) => call.method === "update")).toBe(false)
  })

  it("is read-only while the config file sets it, and says what an empty config list means once unlocked", async () => {
    const locked = await show(makeSnapshot({ site: { frameAncestors: entry(["https://a.example"], { source: "config", locked: true, configValue: ["https://a.example"] }) } }))
    expect(listOf(locked.container).readOnly).toBe(true)
    const unlocked = await show(makeSnapshot({ site: { frameAncestors: entry(["https://a.example"], { source: "studio", unlocked: true, configValue: [] }) } }))
    expect(listOf(unlocked.container).readOnly).toBe(false)
    expect(unlocked.container.textContent).toContain("Config file still sets no other sites.")
  })
})
