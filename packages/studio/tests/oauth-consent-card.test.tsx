// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest"
import React from "react"
import { OAuthConsentCard, type ConsentSummaryData } from "../src/components/OAuthConsentCard.js"
import { act, button, isolateEachTest, mount } from "./support.js"

/**
 * The approval screen is one component for self-host Studio and Cloud Studio. The hosts differ in
 * how they word the heading, how the redirect is shown, and whether a resource and an identity
 * line appear; nothing else.
 */

isolateEachTest()

const SELF_HOST: ConsentSummaryData = {
  heading: "Claude Code wants to access Acme as ada@example.com",
  clientUri: "https://claude.com",
  scope: "openid email",
  redirectUri: "http://127.0.0.1:33333/callback",
  redirectDisplay: "address",
}

const CLOUD: ConsentSummaryData = {
  heading: "Claude Code wants to access acme (staging)",
  clientUri: "",
  scope: "",
  redirectUri: "http://127.0.0.1:33333/callback",
  redirectDisplay: "host",
  resource: "https://acme.supatype.io/mcp",
}

function text(view: { container: HTMLElement }): string {
  return view.container.textContent ?? ""
}

describe("self-host variant", () => {
  it("shows the heading, client address, scope badges and the whole redirect address", async () => {
    const view = await mount(<OAuthConsentCard summary={SELF_HOST} onAnswer={() => {}} />)
    expect(text(view)).toContain("Claude Code wants to access Acme as ada@example.com")
    expect(text(view)).toContain("https://claude.com")
    expect([...view.container.querySelectorAll("li")].map((li) => li.textContent)).toEqual(["openid", "email"])
    expect(view.container.querySelector("code")?.textContent).toBe("http://127.0.0.1:33333/callback")
    expect(text(view)).not.toContain("On ")
    expect(view.container.querySelector("[role=alert]")?.textContent).toContain("Approve only a connection you started yourself")
  })
})

describe("cloud variant", () => {
  it("shows the redirect host in bold, the resource, and the identity slot before the warning", async () => {
    const identity = <p>It will act as your login for this project, ada@example.com.</p>
    const view = await mount(<OAuthConsentCard summary={CLOUD} identity={identity} onAnswer={() => {}} />)
    expect(view.container.querySelector("code")).toBeNull()
    expect(view.container.querySelector("span.font-medium")?.textContent).toBe("127.0.0.1:33333")
    expect(text(view)).toContain("On https://acme.supatype.io/mcp")
    expect(text(view)).toContain("No specific scopes were requested.")
    const body = text(view)
    expect(body.indexOf("It will act as your login")).toBeGreaterThan(body.indexOf("After you answer"))
    expect(body.indexOf("It will act as your login")).toBeLessThan(body.indexOf("Approve only a connection"))
  })
})

describe("answering", () => {
  it("reports Deny and Approve", async () => {
    const onAnswer = vi.fn()
    const view = await mount(<OAuthConsentCard summary={SELF_HOST} onAnswer={onAnswer} />)
    await act(() => button(view.container, "Deny").click())
    await act(() => button(view.container, "Approve").click())
    expect(onAnswer.mock.calls).toEqual([["deny"], ["approve"]])
  })
})
