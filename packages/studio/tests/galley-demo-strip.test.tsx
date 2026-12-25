// @vitest-environment jsdom
import React from "react"
import { describe, expect, it } from "vitest"
import { GalleyDemo } from "../src/demo/index.js"
import { demoSiteLinks } from "../src/demo/site-links.js"
import { isolateEachTest, mount, settle } from "./support.js"

/** The demo's one bar: the host site's links show when the demo address names them. */

isolateEachTest()

const SITE = { home: "/galley", docs: "https://supatype.com/docs/galley.html", signup: "https://app.supatype.com/signup" }
const links = (c: ParentNode): HTMLAnchorElement[] => [...c.querySelectorAll<HTMLAnchorElement>("[data-demo-strip] a")]

describe("the Galley demo's strip", () => {
  it("links home, to the docs and to sign up, each leaving the frame", async () => {
    const { container } = await mount(<GalleyDemo site={SITE} />)
    await settle(6)
    expect(links(container).map((a) => [a.textContent, a.getAttribute("href"), a.target])).toEqual([
      ["Galley", SITE.home, "_top"],
      ["Read the docs", SITE.docs, "_top"],
      ["Start free", SITE.signup, "_top"],
    ])
  })

  it("has no links without them", async () => {
    const { container } = await mount(<GalleyDemo />)
    await settle(6)
    expect(links(container)).toEqual([])
    expect(container.querySelector("[data-demo-strip]")?.textContent).toContain("Nothing you do here is saved.")
  })
})

describe("the links read from the demo's address", () => {
  const search = (values: Record<string, string>): string => `?${new URLSearchParams(values).toString()}`

  it("takes root-relative and http(s) addresses", () => {
    expect(demoSiteLinks(search(SITE))).toEqual(SITE)
  })

  it.each([
    "javascript:alert(1)",
    "JavaScript:alert(1)",
    "data:text/html,x",
    "//evil.example",
    "/\\evil.example",
    "/\t/evil.example",
    "galley",
    "",
  ])("rejects %j", (bad) => {
    expect(demoSiteLinks(search({ ...SITE, signup: bad }))).toBeUndefined()
  })

  it("is nothing unless all three are there", () => {
    expect(demoSiteLinks("")).toBeUndefined()
    expect(demoSiteLinks(search({ home: "/", docs: "/docs" }))).toBeUndefined()
  })
})
