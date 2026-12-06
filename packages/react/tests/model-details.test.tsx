/**
 * The provider's `models` prop and the internal hook that reads it. The prop is the one public
 * thing this adds: an app passes the `models` its generated file exports, once, and the parts
 * beneath read their model from it. The hook is internal until the public entry exists.
 */

import React from "react"
import { afterEach, describe, expect, it, vi } from "vitest"
import { act, create, type ReactTestRenderer } from "react-test-renderer"
import { createClient, type AnyDatabase } from "@supatype/client"
import type { ModelDetails, ModelDetailsDocument } from "@supatype/common"
import { SupatypeProvider } from "../src/context.js"
import { useModelDetails } from "../src/auto/use-model-details.js"
import * as publicEntry from "../src/index.js"

const client = createClient<AnyDatabase>({ url: "http://localhost:9999", anonKey: "anon" })

/** What `supatype/generated/models.ts` exports, as an `as const` literal. */
const models = {
  version: 1,
  models: [
    {
      name: "Post",
      tableName: "posts",
      label: "Post",
      labelPlural: "Posts",
      primaryKey: ["id"],
      listColumns: ["title"],
      searchFields: ["title"],
      defaultSort: null,
      singleton: false,
      primaryKeyTyped: false,
      fields: [
        { name: "title", label: "Title", widget: "text", required: true, readOnly: false, localized: false, showInList: true, filterable: true, sortable: true },
      ],
    },
  ],
} as const

/** The prop's type accepts the generated literal as it is. */
const typed: ModelDetailsDocument = models

function Probe({ table, seen }: { table: string; seen: ModelDetails[] }): React.ReactElement {
  seen.push(useModelDetails(table))
  return <p>ok</p>
}

interface Rendered {
  tree: ReactTestRenderer | null
}

/** Renders `tree`; returns what it threw, if anything. */
async function renderError(tree: React.ReactElement): Promise<string | null> {
  vi.spyOn(console, "error").mockImplementation(() => undefined)
  try {
    await act(async () => {
      create(tree)
    })
    return null
  } catch (err) {
    return err instanceof Error ? err.message : String(err)
  }
}

afterEach(() => {
  vi.restoreAllMocks()
})

describe("SupatypeProvider models", () => {
  it("hands the document to the parts beneath it", async () => {
    const seen: ModelDetails[] = []
    expect(await renderError(<SupatypeProvider client={client} models={typed}><Probe table="posts" seen={seen} /></SupatypeProvider>)).toBeNull()
    expect(seen[0]?.name).toBe("Post")
    expect(seen[0]?.fields[0]?.name).toBe("title")
  })

  it("still renders with no models, for an app that never uses the parts", async () => {
    const rendered: Rendered = { tree: null }
    await act(async () => {
      rendered.tree = create(<SupatypeProvider client={client}><p>plain</p></SupatypeProvider>)
    })
    expect(JSON.stringify(rendered.tree?.toJSON())).toContain("plain")
  })

  it("reads the document once for one prop, however often it renders", async () => {
    const seen: ModelDetails[] = []
    const rendered: Rendered = { tree: null }
    const ui = (n: number): React.ReactElement => (
      <SupatypeProvider client={client} models={typed}><Probe table="posts" seen={seen} /><span>{n}</span></SupatypeProvider>
    )
    await act(async () => {
      rendered.tree = create(ui(1))
    })
    await act(async () => {
      rendered.tree?.update(ui(2))
    })
    expect(seen.length).toBeGreaterThan(1)
    expect(new Set(seen).size).toBe(1)
  })

  it("adds nothing to the public entry but the prop", () => {
    expect(Object.keys(publicEntry)).not.toContain("useModelDetails")
    expect(Object.keys(publicEntry)).not.toContain("ModelDetailsContext")
  })
})

describe("useModelDetails", () => {
  it("says what to do when the provider was given no models", async () => {
    const message = await renderError(<SupatypeProvider client={client}><Probe table="posts" seen={[]} /></SupatypeProvider>)
    expect(message).toContain("SupatypeProvider")
    expect(message).toContain("models")
    expect(message).toContain("supatype/generated/models")
  })

  it("says the same outside a provider", async () => {
    const message = await renderError(<Probe table="posts" seen={[]} />)
    expect(message).toContain("supatype/generated/models")
  })

  it("says to run supatype generate when the table is not in the document", async () => {
    const message = await renderError(<SupatypeProvider client={client} models={typed}><Probe table="comments" seen={[]} /></SupatypeProvider>)
    expect(message).toContain('"comments"')
    expect(message).toContain("supatype generate")
  })

  it("passes on the reader's message for a document it cannot use", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined)
    const newer = { version: 77, models: [] }
    const message = await renderError(<SupatypeProvider client={client} models={newer}><Probe table="posts" seen={[]} /></SupatypeProvider>)
    expect(message).toMatch(/version 77/)
    expect(message).toContain("supatype generate")
  })
})
