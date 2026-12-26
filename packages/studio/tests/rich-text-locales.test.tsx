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

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

/** Every localized fixture the editor wrote: a node's name, then one document per locale. */
const LOCALIZED: Record<string, Record<string, unknown>> = (() => {
  const raw: unknown = JSON.parse(
    readFileSync(join(dirname(fileURLToPath(import.meta.url)), "../../common/tests/fixtures/lexical-localized.json"), "utf8"),
  )
  if (!isObject(raw)) throw new Error("lexical-localized.json is not a map of fixtures")
  return Object.fromEntries(Object.entries(raw).map(([name, locales]) => {
    if (!isObject(locales)) throw new Error(`${name} is not a locale map`)
    return [name, locales]
  }))
})()

/** The first words of a saved document, found by walking its nodes. */
function firstText(node: unknown): string | undefined {
  if (!isObject(node)) return undefined
  if (typeof node["text"] === "string") return node["text"]
  const children = isObject(node["root"]) ? node["root"]["children"] : node["children"]
  if (!Array.isArray(children)) return undefined
  for (const child of children) {
    const found = firstText(child)
    if (found !== undefined) return found
  }
  return undefined
}

function wordsIn(name: string, locale: string): string {
  const words = firstText(LOCALIZED[name]?.[locale])
  if (words === undefined) throw new Error(`${name} has no ${locale} words`)
  return words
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

async function showIn(name: string, currentLocale: string, onChange = vi.fn()): Promise<void> {
  await act(async () => {
    root.render(
      <EditFormFieldList
        fields={[FIELD]}
        values={{ bio: LOCALIZED[name] }}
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

describe.each(Object.keys(LOCALIZED))("a localized rich text field with the %s fixture", (name) => {
  it("shows the document of the locale being edited and reports no edit", async () => {
    const onChange = vi.fn()
    await showIn(name, "de", onChange)
    expect(container.querySelector("[role=status]")).toBeNull()
    expect(container.textContent).toContain(wordsIn(name, "de"))
    expect(container.textContent).not.toContain(wordsIn(name, "en"))
    expect(onChange).not.toHaveBeenCalled()
  })

  it("shows the default locale's words as the placeholder of a locale with no document", async () => {
    await showIn(name, "fr")
    expect(container.textContent).toContain(wordsIn(name, "en"))
  })
})

it("shows the divider itself, not only the words round it", async () => {
  await showIn("divider", "de")
  expect(container.querySelector("hr")).not.toBeNull()
})
