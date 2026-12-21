// @vitest-environment jsdom
import React, { act } from "react"
import { readFileSync } from "node:fs"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"
import { createRoot, type Root } from "react-dom/client"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { EditFormFieldList } from "../src/components/EditFormFieldList.js"
import { testField } from "./support.js"

/**
 * A `Localized<RichText>` field holds one document per locale. The edit form shows the document of
 * the locale being edited, and a locale with no document yet shows the default locale's words as
 * its placeholder, so a translator sees what they are translating.
 */

const LOCALIZED: unknown = JSON.parse(
  readFileSync(join(dirname(fileURLToPath(import.meta.url)), "../../common/tests/fixtures/lexical-localized.json"), "utf8"),
)

function dividerValue(): Record<string, unknown> {
  if (typeof LOCALIZED !== "object" || LOCALIZED === null || !("divider" in LOCALIZED)) throw new Error("no divider fixture")
  const divider = LOCALIZED.divider
  if (typeof divider !== "object" || divider === null) throw new Error("divider fixture is not a locale map")
  return { ...divider }
}

const FIELD = testField({ name: "bio", widget: "richtext", localized: true })

let container: HTMLDivElement
let root: Root

beforeEach(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true
  container = document.createElement("div")
  document.body.appendChild(container)
  root = createRoot(container)
})

afterEach(() => {
  act(() => root.unmount())
  container.remove()
})

async function showIn(currentLocale: string, onChange = vi.fn()): Promise<void> {
  await act(async () => {
    root.render(
      <EditFormFieldList
        fields={[FIELD]}
        values={{ bio: dividerValue() }}
        onChange={onChange}
        keyColumns={[]}
        currentLocale={currentLocale}
        defaultLocale="en"
        recordSyncKey="1"
        slugFollowSource={false}
      />,
    )
  })
  for (let i = 0; i < 5; i++) {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0))
    })
  }
}

describe("a localized rich text field", () => {
  it("shows the document of the locale being edited, divider included", async () => {
    const onChange = vi.fn()
    await showIn("de", onChange)
    expect(container.textContent).toContain("Über der Linie")
    expect(container.textContent).not.toContain("Above the line")
    expect(container.querySelector("hr")).not.toBeNull()
    expect(onChange).not.toHaveBeenCalled()
  })

  it("shows the default locale's words as the placeholder of a locale with no document", async () => {
    await showIn("fr")
    expect(container.querySelector("hr")).toBeNull()
    expect(container.textContent).toContain("Above the line")
  })
})
