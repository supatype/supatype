// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest"
import React from "react"
import { MemoryRouter } from "react-router-dom"
import * as studio from "../src/index.js"
import { TertiaryNav } from "../src/components/TertiaryNav.js"
import { SubNavProvider } from "../src/hooks/useSubNav.js"
import { act, isolateEachTest, mount } from "./support.js"

/** A host page's own entries in the third menu row, where Studio's sections have their tabs. */

isolateEachTest()

const onData = vi.fn()

function Entries(): React.ReactElement {
  return (
    <studio.SubNav actions={<studio.SubNavItem href="/export" download="app.zip">Export</studio.SubNavItem>}>
      <studio.SubNavItem onClick={onData}>Data</studio.SubNavItem>
    </studio.SubNav>
  )
}

let leave: () => void = () => undefined
function Page({ path }: { path: string }): React.ReactElement {
  const [here, setHere] = React.useState(true)
  leave = () => { setHere(false) }
  return (
    <MemoryRouter initialEntries={[path]}>
      <SubNavProvider>
        <TertiaryNav leading={<button type="button">Menu</button>} />
        <main>{here && <Entries />}</main>
      </SubNavProvider>
    </MemoryRouter>
  )
}

const textOf = (container: HTMLElement, selector: string): string | undefined => container.querySelector(selector)?.textContent ?? undefined

describe("SubNav", () => {
  it("draws the page's entries in the menu row, after the panel's button, at every width", async () => {
    const { container } = await mount(<Page path="/cloud/builder" />)
    expect(textOf(container, "nav")).toBe("MenuDataExport")
    expect(textOf(container, "main")).toBe("")
    expect(container.querySelector("nav")?.className).not.toContain("md:hidden")
    await act(() => { container.querySelectorAll<HTMLButtonElement>("nav button")[1]?.click() })
    expect(onData).toHaveBeenCalledOnce()
    expect(container.querySelector("nav a")?.getAttribute("download")).toBe("app.zip")
  })

  it("gives the row back when the page goes", async () => {
    const { container } = await mount(<Page path="/cloud/builder" />)
    await act(() => { leave() })
    expect(textOf(container, "nav")).toBe("Menu")
    expect(container.querySelector("nav")?.className).toContain("md:hidden")
  })

  it("takes the place of the route's own tabs, which come back after it", async () => {
    const { container } = await mount(<Page path="/api/graphql" />)
    expect(textOf(container, "nav")).toBe("MenuDataExport")
    await act(() => { leave() })
    expect(textOf(container, "nav")).toBe("MenuDocsSettings")
  })

  it("draws where it stands outside Studio's shell", async () => {
    const { container } = await mount(<Entries />)
    expect(container.textContent).toBe("DataExport")
  })
})
