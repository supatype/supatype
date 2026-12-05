import React from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { MemoryRouter } from "react-router-dom"
import { describe, expect, it } from "vitest"
import { Sidebar } from "../src/components/Sidebar.js"
import { testConfig } from "./support.js"

// A user saw the rail's icons shift sideways as it opened: closed, each item centred its icon, and
// open, it put the icon at its own left padding. The icon has to sit at the same place either way,
// so only the labels appear as the rail widens.

/** The classes on each rail item that place its icon across: horizontal padding and justification. */
function iconPlacement(drawer: boolean): string[] {
  const html = renderToStaticMarkup(
    <MemoryRouter initialEntries={["/"]}>
      <Sidebar config={testConfig()} drawer={drawer} />
    </MemoryRouter>,
  )
  const buttons = [...html.matchAll(/<button[^>]*data-ui="list-button"[^>]*class="([^"]*)"/g)]
  return buttons.map((m) => (m[1] ?? "").split(/\s+/).filter((c) => /^(p|px|pl|pr)-|^justify-/.test(c)).sort().join(" "))
}

describe("the rail's icons", () => {
  it("stay where they are when the rail opens", () => {
    const closed = iconPlacement(false)
    expect(closed.length).toBeGreaterThan(0)
    expect(iconPlacement(true)).toEqual(closed)
  })
})
