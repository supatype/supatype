// @vitest-environment jsdom
import React from "react"
import { beforeEach, describe, expect, it, vi } from "vitest"
import type { OnSelectBlock } from "@supatype/editor"
import { BlockInspectorProvider, useBlockInspector, type InspectedBlock } from "../src/components/block-inspector.js"
import { RichTextWidget } from "../src/widgets/RichTextWidget.js"
import { RecordFieldContext } from "../src/widgets/block-depth.js"
import { act, isolateEachTest, mount, testField } from "./support.js"

/**
 * What a block selected in a rich text document tells the host's assistant. The editor is replaced
 * by a stub that keeps the selection callback Studio passes it.
 */

const seen: { select: OnSelectBlock | undefined } = { select: undefined }

vi.mock("@supatype/editor", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@supatype/editor")>()
  return { ...actual, RichTextEditor: (props: { onSelectBlock?: OnSelectBlock }) => { seen.select = props.onSelectBlock; return null } }
})

isolateEachTest()

beforeEach(() => { seen.select = undefined })

const CONFIG = testField({ name: "notes", widget: "richtext", options: { blockTypes: [{ name: "hero", label: "Hero", fields: [] }] } })

async function selectHero(within?: string): Promise<InspectedBlock["source"]> {
  const current: { block: InspectedBlock | null } = { block: null }
  function Probe(): null {
    current.block = useBlockInspector().inspected
    return null
  }
  await mount(
    <BlockInspectorProvider>
      <Probe />
      <RecordFieldContext.Provider value={within}>
        <RichTextWidget config={CONFIG} value={null} onChange={() => {}} readOnly={false} />
      </RecordFieldContext.Provider>
    </BlockInspectorProvider>,
  )
  await act(() => { seen.select?.({ key: "k1", block: { type: "hero", data: {} }, onChange: () => {} }) })
  return current.block?.source
}

describe("a block selected in a rich text document", () => {
  it("is named by the rich text field and its type", async () => {
    expect(await selectHero()).toEqual({ field: "notes", type: "hero" })
  })

  it("is named by the record's field when the document sits inside a block", async () => {
    expect(await selectHero("body")).toEqual({ field: "body", type: "hero" })
  })
})
