// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest"
import React from "react"
import type { OAuthClientInfo } from "@supatype/client"
import { OAuthConsentCard, type ConsentSummaryData } from "../src/components/OAuthConsentCard.js"
import { ConsentOrgPicker } from "../src/components/ConsentOrgPicker.js"
import { OAuthGrantList, type OAuthGrantRow } from "../src/components/OAuthGrantList.js"
import { act, button, isolateEachTest, mount } from "./support.js"

isolateEachTest()

const SUMMARY: ConsentSummaryData = {
  heading: "Claude wants to access your Supatype account",
  clientUri: "",
  scope: "mcp:read",
  redirectUri: "https://claude.ai/api/mcp/auth_callback",
  redirectDisplay: "address",
}

const DYNAMIC: OAuthClientInfo = { id: "c1", name: "Claude", uri: "", logoUri: "", verified: false, registrationType: "dynamic" }
const TRUSTED: OAuthClientInfo = { id: "c2", name: "Acme", uri: "", logoUri: "", verified: true, registrationType: "manual" }
const METADATA: OAuthClientInfo = { id: "https://app.example.com/client.json", name: "App", uri: "", logoUri: "", verified: false, registrationType: "metadata_document" }

const ORGS = [
  { id: "o1", name: "Acme" },
  { id: "o2", name: "Globex" },
]

function text(view: { container: HTMLElement }): string {
  return view.container.textContent ?? ""
}

describe("OAuthConsentCard trust and choices", () => {
  it("renders no trust statement and no choices for a caller that passes neither", async () => {
    const view = await mount(<OAuthConsentCard summary={SUMMARY} onAnswer={() => {}} />)
    expect(text(view)).not.toContain("Unverified")
    expect(text(view)).not.toContain("Verified")
    expect(view.container.querySelector("[data-ui=badge]")?.textContent).toBe("mcp:read")
  })

  it("renders the choices between the summary and the actions", async () => {
    const choices = <p>PICK ORGS</p>
    const view = await mount(<OAuthConsentCard summary={SUMMARY} options={{ choices: { node: choices, valid: true } }} onAnswer={() => {}} />)
    const body = text(view)
    expect(body.indexOf("PICK ORGS")).toBeGreaterThan(body.indexOf("After you answer"))
    expect(body.indexOf("PICK ORGS")).toBeLessThan(body.indexOf("Deny"))
  })

  it("warns about an unverified client and shows the redirect host", async () => {
    const view = await mount(<OAuthConsentCard summary={SUMMARY} options={{ client: DYNAMIC }} onAnswer={() => {}} />)
    expect(text(view)).toContain("Unverified")
    expect(text(view)).toContain("This app registered itself")
    expect(view.container.querySelector("strong")?.textContent).toBe("claude.ai")
  })

  it("says a verified client is verified and gives no warning", async () => {
    const view = await mount(<OAuthConsentCard summary={SUMMARY} options={{ client: TRUSTED }} onAnswer={() => {}} />)
    expect(text(view)).toContain("Verified")
    expect(text(view)).not.toContain("Unverified")
    expect(text(view)).not.toContain("registered itself")
  })

  it("names a metadata document client by its host and does not call it unverified", async () => {
    const view = await mount(<OAuthConsentCard summary={SUMMARY} options={{ client: METADATA }} onAnswer={() => {}} />)
    expect(text(view)).toContain("Identified by app.example.com")
    expect(text(view)).not.toContain("Unverified")
  })

  it("disables Approve but not Deny when the choices are not valid", async () => {
    const onAnswer = vi.fn()
    const view = await mount(<OAuthConsentCard summary={SUMMARY} options={{ choices: { node: <p>PICK</p>, valid: false } }} onAnswer={onAnswer} />)
    expect(button(view.container, "Approve").disabled).toBe(true)
    await act(() => button(view.container, "Deny").click())
    expect(onAnswer).toHaveBeenCalledWith("deny")
  })
})

describe("ConsentOrgPicker", () => {
  it("labels the group and each organisation, and reflects the selection", async () => {
    const view = await mount(<ConsentOrgPicker organisations={ORGS} value={{ orgIds: ["o2"], readOnly: true }} onChange={() => {}} />)
    expect(view.container.querySelector("[role=group]")?.getAttribute("aria-label")).toBe("Organisations")
    const boxes = [...view.container.querySelectorAll<HTMLInputElement>("input[type=checkbox]")]
    expect(boxes.map((b) => b.closest("label")?.textContent)).toEqual(["Acme", "Globex"])
    expect(boxes.map((b) => b.checked)).toEqual([false, true])
  })

  it("shows the Read only switch by default and hides it when offersWrite is false", async () => {
    const value = { orgIds: ["o1"], readOnly: true }
    const shown = await mount(<ConsentOrgPicker organisations={ORGS} value={value} onChange={() => {}} />)
    expect(shown.container.querySelector("[role=switch]")?.getAttribute("aria-label")).toBe("Read only")
    const hidden = await mount(<ConsentOrgPicker organisations={ORGS} value={value} offersWrite={false} onChange={() => {}} />)
    expect(hidden.container.querySelector("[role=switch]")).toBeNull()
    expect(text(hidden)).not.toContain("It can look but not change anything.")
    expect(hidden.container.querySelectorAll("input[type=checkbox]").length).toBe(2)
  })

  it("reports a ticked and an unticked organisation", async () => {
    const onChange = vi.fn()
    const view = await mount(<ConsentOrgPicker organisations={ORGS} value={{ orgIds: ["o2"], readOnly: true }} onChange={onChange} />)
    const [acme, globex] = [...view.container.querySelectorAll<HTMLInputElement>("input[type=checkbox]")]
    await act(() => acme?.click())
    expect(onChange).toHaveBeenLastCalledWith({ orgIds: ["o2", "o1"], readOnly: true })
    await act(() => globex?.click())
    expect(onChange).toHaveBeenLastCalledWith({ orgIds: [], readOnly: true })
  })

  it("toggles read only through a labelled switch", async () => {
    const onChange = vi.fn()
    const view = await mount(<ConsentOrgPicker organisations={ORGS} value={{ orgIds: ["o1"], readOnly: true }} onChange={onChange} />)
    const toggle = view.container.querySelector<HTMLButtonElement>("[role=switch]")
    expect(toggle?.getAttribute("aria-label")).toBe("Read only")
    expect(toggle?.getAttribute("aria-checked")).toBe("true")
    await act(() => toggle?.click())
    expect(onChange).toHaveBeenCalledWith({ orgIds: ["o1"], readOnly: false })
  })

  it("shows none selected as an invalid state and clears it once one is chosen", async () => {
    const empty = await mount(<ConsentOrgPicker organisations={ORGS} value={{ orgIds: [], readOnly: true }} onChange={() => {}} />)
    expect(empty.container.querySelector("[role=alert]")?.textContent).toContain("Choose at least one organisation")
    const chosen = await mount(<ConsentOrgPicker organisations={ORGS} value={{ orgIds: ["o1"], readOnly: true }} onChange={() => {}} />)
    expect(chosen.container.querySelector("[role=alert]")).toBeNull()
  })

  it("offers the deploy level only when asked for and not beside read only", async () => {
    const write = { orgIds: ["o1"], readOnly: false }
    const plain = await mount(<ConsentOrgPicker organisations={ORGS} value={write} onChange={() => {}} />)
    expect(plain.container.querySelector("#deploy-level")).toBeNull()
    const readOnly = await mount(<ConsentOrgPicker organisations={ORGS} value={{ ...write, readOnly: true }} offersDeploy onChange={() => {}} />)
    expect(readOnly.container.querySelector("#deploy-level")).toBeNull()
    const offered = await mount(<ConsentOrgPicker organisations={ORGS} value={write} offersDeploy onChange={() => {}} />)
    const select = offered.container.querySelector<HTMLSelectElement>("#deploy-level")
    expect(select?.value).toBe("records")
    expect(text(offered)).not.toContain("It may change your schema")
  })

  it("chooses deploy, shows what it allows, and drops it when read only is switched back on", async () => {
    const onChange = vi.fn()
    const view = await mount(<ConsentOrgPicker organisations={ORGS} value={{ orgIds: ["o1"], readOnly: false }} offersDeploy onChange={onChange} />)
    const select = view.container.querySelector<HTMLSelectElement>("#deploy-level")
    await act(() => { if (select) { select.value = "deploy"; select.dispatchEvent(new Event("change", { bubbles: true })) } })
    expect(onChange).toHaveBeenLastCalledWith({ orgIds: ["o1"], readOnly: false, deploy: true })
    const chosen = await mount(<ConsentOrgPicker organisations={ORGS} value={{ orgIds: ["o1"], readOnly: false, deploy: true }} offersDeploy onChange={onChange} />)
    expect(text(chosen)).toContain("It may change your schema, hooks and functions. Changes to production still need your approval in Studio.")
    await act(() => chosen.container.querySelector<HTMLButtonElement>("[role=switch]")?.click())
    expect(onChange).toHaveBeenLastCalledWith({ orgIds: ["o1"], readOnly: true, deploy: false })
  })

  it("offers no select-all control", async () => {
    const view = await mount(<ConsentOrgPicker organisations={ORGS} value={{ orgIds: [], readOnly: true }} onChange={() => {}} />)
    expect(text(view).toLowerCase()).not.toContain("all")
    expect(view.container.querySelectorAll("input[type=checkbox]").length).toBe(2)
  })
})

const GRANT: OAuthGrantRow = {
  id: "g1",
  client: DYNAMIC,
  redirectUri: "https://claude.ai/api/mcp/auth_callback",
  scope: "mcp:read mcp:write org:o1 org:o2",
  grantedAt: "2026-12-01T10:00:00Z",
}
const READ_ONLY_GRANT: OAuthGrantRow = { ...GRANT, id: "g2", client: TRUSTED, scope: "mcp:read org:o2 org:gone" }

function list(over: Partial<React.ComponentProps<typeof OAuthGrantList>> = {}): React.ReactElement {
  return <OAuthGrantList grants={[GRANT, READ_ONLY_GRANT]} organisations={ORGS} revoke={{ onRevoke: () => {} }} {...over} />
}

const DEPLOY_GRANT: OAuthGrantRow = { ...GRANT, id: "g3", scope: "mcp:read mcp:write mcp:deploy org:o1" }

describe("OAuthGrantList", () => {
  it("shows the deploy level and its note only on a deploy grant", async () => {
    const view = await mount(list({ grants: [DEPLOY_GRANT, GRANT] }))
    const rows = [...view.container.querySelectorAll("tbody tr")]
    expect(rows[0]?.textContent).toContain("Read and change your data, schema and code")
    expect(rows[0]?.textContent).toContain("Changes to production still need your approval in Studio.")
    expect(rows[1]?.textContent).not.toContain("schema")
  })

  it("shows a row per grant with client, trust, host, organisations, access and date", async () => {
    const view = await mount(list())
    const rows = [...view.container.querySelectorAll("tbody tr")]
    expect(rows.length).toBe(2)
    expect(rows[0]?.textContent).toContain("Claude")
    expect(rows[0]?.textContent).toContain("Unverified")
    expect(rows[0]?.textContent).toContain("claude.ai")
    expect(rows[0]?.textContent).toContain("Acme, Globex")
    expect(rows[0]?.textContent).toContain("Read and change your data")
    expect(rows[0]?.textContent).toContain("2026-12-01")
    expect(rows[1]?.textContent).toContain("Verified")
    expect(rows[1]?.textContent).toContain("Read your data")
    expect(rows[1]?.textContent).toContain("Globex, gone")
  })

  it("omits the Redirects to column when no row has a redirect and shows it when one does", async () => {
    const bare = { ...GRANT, id: "g3" }
    delete bare.redirectUri
    const without = await mount(list({ grants: [bare] }))
    expect(text(without)).not.toContain("Redirects to")
    expect(without.container.querySelectorAll("tbody tr td").length).toBe(5)
    const withOne = await mount(list({ grants: [bare, GRANT] }))
    expect(text(withOne)).toContain("Redirects to")
    const cells = [...withOne.container.querySelectorAll("tbody tr")].map((row) => row.querySelectorAll("td").length)
    expect(cells).toEqual([6, 6])
  })

  it("renders a note under the app name", async () => {
    const view = await mount(list({ grants: [{ ...GRANT, note: "Used by the CLI" }] }))
    const cell = view.container.querySelector("tbody tr td")
    expect(cell?.querySelector("p")?.textContent).toBe("Used by the CLI")
    expect(cell?.textContent).toContain("Claude")
  })

  it("shows an empty state and no table when there are no grants", async () => {
    const view = await mount(list({ grants: [] }))
    expect(view.container.querySelector("table")).toBeNull()
    expect(text(view)).toContain("No apps are connected to your account.")
  })

  it("calls the handler with the grant id", async () => {
    const onRevoke = vi.fn()
    const view = await mount(list({ revoke: { onRevoke } }))
    await act(() => view.container.querySelector<HTMLButtonElement>("button[aria-label='Revoke Acme']")?.click())
    expect(onRevoke).toHaveBeenCalledWith("g2")
  })

  it("disables only the row being revoked and says so", async () => {
    const onRevoke = vi.fn()
    const view = await mount(list({ revoke: { onRevoke, pending: ["g1"] } }))
    const first = view.container.querySelector<HTMLButtonElement>("button[aria-label='Revoke Claude']")
    const second = view.container.querySelector<HTMLButtonElement>("button[aria-label='Revoke Acme']")
    expect(first?.disabled).toBe(true)
    expect(first?.textContent).toBe("Revoking...")
    expect(second?.disabled).toBe(false)
    expect(second?.textContent).toBe("Revoke")
  })
})
