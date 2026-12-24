// @vitest-environment jsdom
import React, { act, useState } from "react"
import { createRoot, type Root } from "react-dom/client"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { blockAddMessage, blockPathOf } from "@supatype/client/bindings"
import { LocaleContext } from "../src/hooks/useLocale.js"
import { AdminClientContext } from "../src/hooks/useAdminClient.js"
import { AdminConfigContext } from "../src/hooks/useAdminConfig.js"
import { PatternModelContext } from "../src/hooks/usePatterns.js"
import type { PatternConfig } from "../src/config.js"
import { patternsForField, seedPattern } from "../src/lib/block-patterns.js"
import { blockEntriesOf, insertedBlocks } from "../src/lib/block-ops.js"
import { isJsonObject } from "../src/lib/json.js"
import { normalizeAdminConfig } from "../src/lib/normalize-admin-config.js"
import { BlockPicker } from "../src/widgets/BlockPicker.js"
import { BlocksWidget, blockTypesOf } from "../src/widgets/BlocksWidget.js"
import { PageWithSidebar } from "./support-galley-page.js"
import { button, findButton, testClient, testConfig, testField, testModel } from "./support.js"

/**
 * Patterns: runs of blocks declared in config, offered by the one block picker on the fields they
 * fit, and inserted as a deep copy through block-ops. Plain text fills the default language only.
 */

const PAGE = "https://app.example.com"
const BLOCK_TYPES = [
  { name: "hero", label: "Hero", icon: "megaphone", fields: [testField({ name: "heading", label: "Heading", localized: true }), testField({ name: "level", label: "Level" })] },
  { name: "prose", label: "Prose", icon: "text", fields: [testField({ name: "text", label: "Text" })] },
]
const BODY = testField({ name: "body", label: "Body", widget: "blocks", options: { blockTypes: BLOCK_TYPES } })
const LOCALIZED_BODY = testField({ name: "body", label: "Body", widget: "blocks", localized: true, options: { blockTypes: BLOCK_TYPES.map((t) => ({ ...t, fields: t.fields.map((f) => ({ ...f, localized: false })) })) } })
const SIDEBAR = testField({ name: "sidebar", label: "Sidebar", widget: "blocks", options: { blockTypes: [BLOCK_TYPES[1]!] } })

const landing: PatternConfig = {
  name: "landing",
  label: "Landing page",
  description: "A hero and some text",
  blocks: [{ type: "hero", data: { heading: "Welcome", level: 1 } }, { type: "prose", data: { text: "Hello" } }],
}
const pricing: PatternConfig = { name: "pricing", label: "Pricing", fields: ["Page.body"], blocks: [{ type: "prose", data: { text: "Prices" } }] }
const elsewhere: PatternConfig = { name: "elsewhere", label: "Elsewhere", fields: ["Post.body"], blocks: [{ type: "prose", data: { text: "x" } }] }
const mapped: PatternConfig = { name: "mapped", label: "Mapped", blocks: [{ type: "hero", data: { heading: { en: "Welcome", de: "Willkommen" }, level: 1 } }] }

let root: Root | null = null
let container: HTMLDivElement

beforeEach(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true
  vi.spyOn(window, "postMessage").mockImplementation(() => undefined)
  vi.spyOn(HTMLIFrameElement.prototype, "contentWindow", "get").mockReturnValue(window)
  container = document.createElement("div")
  document.body.append(container)
  root = createRoot(container)
})

afterEach(() => {
  act(() => root?.unmount())
  root = null
  document.body.replaceChildren()
  vi.restoreAllMocks()
})

describe("the patterns Studio reads from the admin config", () => {
  it("keeps a well-formed pattern whole", () => {
    expect(normalizeAdminConfig({ patterns: [{ ...landing, fields: ["Page.body"] }] }).patterns).toEqual([{ ...landing, fields: ["Page.body"] }])
  })

  it("drops what cannot be inserted, and what is not a pattern at all", () => {
    const rubbish = [
      "text",
      { name: "", label: "No name", blocks: landing.blocks },
      { name: "nolabel", blocks: landing.blocks },
      { name: "empty", label: "Empty", blocks: [] },
      { name: "untyped", label: "Untyped", blocks: [{ data: {} }, { type: "hero" }, "x"] },
    ]
    expect(normalizeAdminConfig({ patterns: [...rubbish, landing] }).patterns).toEqual([landing])
    expect(normalizeAdminConfig({ patterns: rubbish }).patterns).toBeUndefined()
    expect(normalizeAdminConfig({ patterns: "nope" }).patterns).toBeUndefined()
    expect(normalizeAdminConfig({}).patterns).toBeUndefined()
  })

  it("keeps the usable blocks of a pattern and ignores a malformed targets list", () => {
    const [kept] = normalizeAdminConfig({ patterns: [{ ...landing, fields: "Page.body", blocks: [...landing.blocks, 7] }] }).patterns ?? []
    expect(kept).toEqual(landing)
  })
})

describe("which patterns a field is offered", () => {
  const types = blockTypesOf(BODY.options)

  it("offers an untargeted pattern wherever its block types are allowed, and a targeted one only there", () => {
    const names = (model: string | null, field: string, t = types): string[] => patternsForField([landing, pricing, elsewhere], model, field, t).map((p) => p.name)
    expect(names("Page", "body")).toEqual(["landing", "pricing"])
    expect(names("Post", "body")).toEqual(["landing", "elsewhere"])
    expect(names("Page", "summary")).toEqual(["landing"])
    expect(names(null, "body")).toEqual(["landing"])
  })

  it("does not offer a pattern on a field that lacks one of its block types", () => {
    const proseOnly: PatternConfig = { name: "prose-only", label: "Prose only", blocks: [{ type: "prose", data: {} }] }
    expect(patternsForField([landing, pricing, proseOnly], "Page", "sidebar", blockTypesOf(SIDEBAR.options)).map((p) => p.name)).toEqual(["prose-only"])
  })
})

describe("seeding a pattern", () => {
  const types = blockTypesOf(BODY.options)

  it("fills the default language of a translated field from plain text and leaves the rest as given", () => {
    expect(seedPattern(landing, types, "en")).toEqual([
      { type: "hero", data: { heading: { en: "Welcome" }, level: 1 } },
      { type: "prose", data: { text: "Hello" } },
    ])
  })

  it("seeds the project's default language, whichever it is", () => {
    expect(seedPattern(landing, types, "de")[0]?.data["heading"]).toEqual({ de: "Welcome" })
  })

  it("uses a language map as given, and writes no language it does not name", () => {
    expect(seedPattern(mapped, types, "en")[0]?.data["heading"]).toEqual({ en: "Welcome", de: "Willkommen" })
    expect(seedPattern(mapped, types, "en")[0]?.data["heading"]).not.toHaveProperty("fr")
  })

  it("treats a Lexical document as one value for the default language, not as a map", () => {
    const doc = { root: { type: "root", children: [] } }
    const rich = { name: "r", label: "R", blocks: [{ type: "prose", data: { text: doc } }] }
    const richTypes = [{ name: "prose", label: "Prose", fields: [testField({ name: "text", localized: true })] }]
    expect(seedPattern(rich, richTypes, "en")[0]?.data["text"]).toEqual({ en: doc })
  })

  it("copies deeply, so editing what was inserted never edits the pattern", () => {
    const [hero] = seedPattern(mapped, types, "en")
    const heading = hero!.data["heading"]
    if (!isJsonObject(heading)) throw new Error("heading is not a map")
    heading["en"] = "Changed"
    hero!.data["level"] = 9
    expect(mapped.blocks[0]?.data).toEqual({ heading: { en: "Welcome", de: "Willkommen" }, level: 1 })
  })

  it("inserts at a position, clamped to the ends", () => {
    const entries = [{ type: "prose", data: {} }]
    const blocks = blockEntriesOf([{ type: "hero", data: {} }, { type: "hero", data: {} }])
    expect(insertedBlocks(blocks, entries, 1).map((b) => b.type)).toEqual(["hero", "prose", "hero"])
    expect(insertedBlocks(blocks, entries, 99).map((b) => b.type)).toEqual(["hero", "hero", "prose"])
    expect(insertedBlocks(blocks, entries, -4).map((b) => b.type)).toEqual(["prose", "hero", "hero"])
  })
})

/** Chooses the pattern whose button starts with `label` (its description follows it in the same button). */
function pick(label: string): void {
  const group = document.querySelector('[aria-label="Patterns"]')!
  const found = Array.from(group.querySelectorAll("button")).find((b) => b.textContent?.startsWith(label))
  if (found === undefined) throw new Error(`no "${label}" pattern`)
  act(() => { found.click() })
}

describe("the picker's Patterns group", () => {
  const types = blockTypesOf(BODY.options)

  it("lists each pattern by label with its description, below the block types", async () => {
    const onPick = vi.fn()
    act(() => { root?.render(<BlockPicker blockTypes={types} patterns={{ available: [landing, pricing], onPick }} onPick={() => {}} onClose={() => {}} />) })
    const group = document.querySelector('[role="group"][aria-label="Patterns"]')!
    expect(group.textContent).toContain("Patterns")
    expect(Array.from(group.querySelectorAll("button")).map((b) => b.textContent)).toEqual(["Landing pageA hero and some text", "Pricing"])
    act(() => { Array.from(group.querySelectorAll("button")).find((b) => b.textContent === "Pricing")?.click() })
    expect(onPick).toHaveBeenCalledWith(pricing)
  })

  it("has no group when there are no patterns", () => {
    act(() => { root?.render(<BlockPicker blockTypes={types} patterns={{ available: [], onPick: () => {} }} onPick={() => {}} onClose={() => {}} />) })
    expect(document.querySelector('[aria-label="Patterns"]')).toBeNull()
  })
})

interface WidgetSetup {
  field?: typeof BODY
  value?: unknown
  patterns?: PatternConfig[]
  model?: string
  currentLocale?: string
}

function mountWidget(onChange: (value: unknown) => void, setup: WidgetSetup = {}): void {
  act(() => {
    root?.render(
      <AdminClientContext.Provider value={testClient({ url: "http://localhost:8000" })}>
        <AdminConfigContext.Provider value={testConfig({ patterns: setup.patterns ?? [landing, pricing, elsewhere] })}>
          <PatternModelContext.Provider value={setup.model ?? "Page"}>
            <BlocksWidget
              config={setup.field ?? BODY}
              value={setup.value ?? [{ type: "prose", data: { text: "Existing" } }]}
              onChange={onChange}
              readOnly={false}
              currentLocale={setup.currentLocale ?? "en"}
              defaultLocale="en"
            />
          </PatternModelContext.Provider>
        </AdminConfigContext.Provider>
      </AdminClientContext.Provider>,
    )
  })
}

/** The heading of the second block of what the widget handed to the form: the first block a pattern inserted. */
function insertedHeading(value: unknown): unknown {
  return blockEntriesOf(value)[1]?.data["heading"]
}

describe("inserting a pattern from the blocks widget", () => {
  it("offers the patterns that apply to this field, and not another model's", () => {
    mountWidget(() => {})
    act(() => { button(container, "Add block").click() })
    const group = document.querySelector('[aria-label="Patterns"]')!
    expect(Array.from(group.querySelectorAll("button")).map((b) => b.textContent)).toEqual(["Landing pageA hero and some text", "Pricing"])
  })

  it("shows no group when the project has no pattern for the field", () => {
    mountWidget(() => {}, { patterns: [elsewhere] })
    act(() => { button(container, "Add block").click() })
    expect(document.querySelector('[aria-label="Patterns"]')).toBeNull()
    expect(findButton(document.body, "Prose")).toBeDefined()
  })

  it("adds the pattern's blocks after the existing ones, seeding the default language, and closes the picker", () => {
    const onChange = vi.fn()
    mountWidget(onChange)
    act(() => { button(container, "Add block").click() })
    pick("Landing page")
    expect(onChange).toHaveBeenCalledWith([
      { type: "prose", data: { text: "Existing" } },
      { type: "hero", data: { heading: { en: "Welcome" }, level: 1 } },
      { type: "prose", data: { text: "Hello" } },
    ])
    expect(document.querySelector('[data-ui="dialog"]')).toBeNull()
  })

  it("writes no other language when a non-default language is being edited, unless the pattern gives a map", () => {
    const onChange = vi.fn()
    mountWidget(onChange, { currentLocale: "de" })
    act(() => { button(container, "Add block").click() })
    pick("Landing page")
    const plain = insertedHeading(onChange.mock.calls[0]?.[0])
    expect(plain).toEqual({ en: "Welcome" })
    expect(plain).not.toHaveProperty("de")

    onChange.mockClear()
    mountWidget(onChange, { currentLocale: "de", patterns: [mapped] })
    act(() => { button(container, "Add block").click() })
    pick("Mapped")
    expect(insertedHeading(onChange.mock.calls[0]?.[0])).toEqual({ en: "Welcome", de: "Willkommen" })
  })

  it("puts the blocks of a field with its own array per language into the current language's array", () => {
    const onChange = vi.fn()
    mountWidget(onChange, { field: LOCALIZED_BODY, value: { en: [{ type: "prose", data: { text: "EN" } }], de: [] }, currentLocale: "de" })
    act(() => { button(container, "Add block").click() })
    pick("Landing page")
    expect(onChange).toHaveBeenCalledWith({
      en: [{ type: "prose", data: { text: "EN" } }],
      de: [{ type: "hero", data: { heading: "Welcome", level: 1 } }, { type: "prose", data: { text: "Hello" } }],
    })
  })
})

describe("inserting a pattern from Page mode", () => {
  const hero = { type: "hero", data: { heading: { en: "A" } } }
  const prose = { type: "prose", data: { text: "B" } }
  let current: Record<string, unknown> = {}

  function Harness({ patterns, locale = "en", values, field }: { patterns: PatternConfig[]; locale?: string; values: Record<string, unknown>; field?: typeof BODY }): React.ReactElement {
    const [state, setState] = useState(values)
    current = state
    return (
      <AdminClientContext.Provider value={testClient({ url: "http://localhost:8000" })}>
        <AdminConfigContext.Provider value={testConfig({ patterns })}>
         <LocaleContext.Provider value={{ currentLocale: locale, defaultLocale: "en", locales: [{ code: "en", label: "English" }, { code: "de", label: "Deutsch" }], setLocale: () => undefined }}>
          <PageWithSidebar
            previewUrl={`${PAGE}/home`}
            model={testModel({ name: "Page", label: "Page" })}
            canWrite
            form={{
              fields: [field ?? BODY],
              values: state,
              onChange: (name, value) => { setState((prev) => ({ ...prev, [name]: value })) },
              keyColumns: ["id"],
              currentLocale: locale,
              defaultLocale: "en",
              recordSyncKey: "r1",
              slugFollowSource: false,
            }}
          />
         </LocaleContext.Provider>
        </AdminConfigContext.Provider>
      </AdminClientContext.Provider>
    )
  }

  function pageAsks(at: number): void {
    const event = Object.assign(new Event("message"), { data: blockAddMessage("body", blockPathOf("body", at)), origin: PAGE, source: window })
    act(() => { window.dispatchEvent(event) })
  }

  const types = (): string[] => blockEntriesOf(current["body"]).map((b) => b.type)

  it("inserts the pattern's blocks where the page asked, and selects the first of them", () => {
    act(() => { root?.render(<Harness patterns={[landing]} values={{ body: [hero, prose] }} />) })
    pageAsks(1)
    pick("Landing page")
    expect(types()).toEqual(["hero", "hero", "prose", "prose"])
    expect(blockEntriesOf(current["body"])[1]?.data["heading"]).toEqual({ en: "Welcome" })
    expect(document.querySelector('[data-ui="dialog"]')).toBeNull()
    expect(document.querySelector('[aria-label="Record metadata"] #field-heading')).not.toBeNull()
  })

  it("offers only the patterns that apply to the field being added to", () => {
    act(() => { root?.render(<Harness patterns={[landing, elsewhere]} values={{ body: [] }} />) })
    pageAsks(0)
    const group = document.querySelector('[aria-label="Patterns"]')!
    expect(Array.from(group.querySelectorAll("button")).map((b) => b.textContent)).toEqual(["Landing pageA hero and some text"])
  })

  it("seeds the default language, not the one being edited, when the blocks share one structure", () => {
    act(() => { root?.render(<Harness patterns={[landing]} locale="de" values={{ body: [prose] }} />) })
    pageAsks(0)
    pick("Landing page")
    expect(blockEntriesOf(current["body"])[0]?.data["heading"]).toEqual({ en: "Welcome" })
  })

  it("inserts into the current language's array for a field with one array per language", () => {
    act(() => { root?.render(<Harness patterns={[landing]} locale="de" field={LOCALIZED_BODY} values={{ body: { en: [prose], de: [] } }} />) })
    pageAsks(0)
    pick("Landing page")
    const body = current["body"]
    if (!isJsonObject(body)) throw new Error("body is not a map of language to blocks")
    expect(body["en"]).toEqual([prose])
    expect(blockEntriesOf(body["de"]).map((b) => b.type)).toEqual(["hero", "prose"])
  })
})
