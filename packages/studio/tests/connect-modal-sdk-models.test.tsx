// @vitest-environment jsdom
import React from "react"
import { describe, expect, it, vi } from "vitest"
import { sampleQueryOf, ConnectModal } from "../src/components/ConnectModal.js"
import { AdminClientContext } from "../src/hooks/useAdminClient.js"
import { AdminConfigContext } from "../src/hooks/useAdminConfig.js"
import { ConnectionCtx } from "../src/hooks/useConnection.js"
import { NoModelsGuideContext } from "../src/hooks/useNoModelsGuide.js"
import type { AdminConfig } from "../src/config.js"
import type { NoModelsGuideProps } from "../src/types.js"
import {
  act,
  button,
  isolateEachTest,
  mount,
  testClient,
  testConfig,
  testField,
  testModel,
} from "./support.js"

/**
 * A project with no models used to be handed a generated-client import and a `posts` query: the
 * first thing it copied failed. The SDK tab now shows the host's zero-model guide with a way into
 * Studio MCP, and once models exist it reads the real table and a readable field from the config.
 */

isolateEachTest()

const CLIENT = testClient({ url: "http://localhost:8000/studio/proxy", token: "t" })
const CONNECTION = { apiUrl: "https://api.acme.com", anonKey: "anon" }

function Providers({
  config,
  guide,
  children,
}: {
  config: AdminConfig
  guide?: React.ComponentType<NoModelsGuideProps> | undefined
  children: React.ReactElement
}): React.ReactElement {
  return (
    <AdminClientContext.Provider value={CLIENT}>
      <AdminConfigContext.Provider value={config}>
        <ConnectionCtx.Provider value={CONNECTION}>
          <NoModelsGuideContext.Provider value={guide ?? null}>{children}</NoModelsGuideContext.Provider>
        </ConnectionCtx.Provider>
      </AdminConfigContext.Provider>
    </AdminClientContext.Provider>
  )
}

async function openPanel(
  config: AdminConfig,
  guide?: React.ComponentType<NoModelsGuideProps>,
): Promise<void> {
  vi.stubGlobal("fetch", async () => Response.json({ direct: null, pooler: null }))
  await mount(
    <Providers config={config} guide={guide}>
      <ConnectModal open onClose={() => undefined} />
    </Providers>,
  )
}

function code(): string {
  return Array.from(document.body.querySelectorAll("pre")).map((pre) => pre.textContent ?? "").join("\n")
}

const panelText = (): string => document.body.textContent ?? ""

async function chooseFramework(id: string): Promise<void> {
  const select = document.body.querySelector("select")
  if (!select) throw new Error("no framework select")
  await act(async () => {
    const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value")?.set
    setter?.call(select, id)
    select.dispatchEvent(new Event("change", { bubbles: true }))
  })
}

const ARTICLES = testModel({
  name: "article",
  label: "Article",
  tableName: "articles",
  primaryKey: "id",
  fields: [testField({ name: "id" }), testField({ name: "headline" })],
})

describe("the Connect panel with no models", () => {
  it("renders the host's connect guide and no generated-client snippet or posts query", async () => {
    const seen: string[] = []
    function Guide({ surface }: NoModelsGuideProps): React.ReactElement {
      seen.push(surface)
      return <p data-guide={surface}>Push commands and MCP option</p>
    }
    await openPanel(testConfig(), Guide)

    expect(seen).toEqual(["connect"])
    expect(panelText()).toContain("Push commands and MCP option")
    expect(code()).not.toContain("generated/client")
    expect(panelText()).not.toContain("from('posts')")
  })

  it("switches to the Studio MCP tab from the MCP action", async () => {
    await openPanel(testConfig())
    await act(async () => button(document.body, "Open Studio MCP").click())
    expect(panelText()).toContain("claude mcp add --transport http myproject https://api.acme.com/mcp")
    expect(document.body.querySelector("a[href='https://supatype.com/docs/mcp.html']")).not.toBeNull()
  })
})

describe("the Connect panel's SDK snippets with models", () => {
  it("uses the real table and a readable field instead of posts", async () => {
    await openPanel(testConfig({ models: [ARTICLES] }))
    expect(code()).toContain("useQuery('articles'")
    expect(code()).toContain("{row.headline}")
    expect(code()).not.toContain("useQuery('posts'")
    await chooseFramework("vanilla")
    const snippets = code()
    expect(snippets).toContain(".from('articles')")
    expect(snippets).toContain(".select('id, headline')")
    expect(snippets).not.toContain("from('posts')")
  })

  it("prefers a title field when the model has one", async () => {
    const posts = testModel({
      tableName: "articles",
      primaryKey: "id",
      fields: [
        testField({ name: "id" }),
        testField({ name: "headline" }),
        testField({ name: "title" }),
      ],
    })
    await openPanel(testConfig({ models: [posts] }))
    expect(code()).toContain("{row.title}")
    await chooseFramework("vanilla")
    expect(code()).toContain(".select('id, title')")
  })

  it("explains push writes the generated client and links to the docs", async () => {
    await openPanel(testConfig({ models: [ARTICLES] }))
    const text = panelText()
    expect(text).toContain("supatype push")
    expect(text).toContain("supatype/generated/client")
    expect(document.body.querySelector("a[href='https://supatype.com/docs/cli.html']")).not.toBeNull()
    expect(document.body.querySelector("a[href='https://supatype.com/docs/mcp.html']")).not.toBeNull()
  })
})

describe("the Connect panel's SSR client files", () => {
  it("uses the current server client type and no missing local types file", async () => {
    await openPanel(testConfig({ models: [ARTICLES] }))
    const selects = Array.from(document.body.querySelectorAll("select"))
    const variant = selects[1]
    if (!variant) throw new Error("no variant select")
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value")?.set
      setter?.call(variant, "app-router-ssr")
      variant.dispatchEvent(new Event("change", { bubbles: true }))
    })
    expect(code()).toContain("createServerClient<AugmentedDatabase>")
    expect(code()).toContain("from '@supatype/client'")
    expect(code()).not.toContain("./types/supatype")
    expect(code()).toContain(".from('articles')")
  })
})

describe("sampleQueryOf", () => {
  it("returns null with no models", () => {
    expect(sampleQueryOf(testConfig())).toBeNull()
  })

  it("picks the table, primary key and first non-key field", () => {
    expect(sampleQueryOf(testConfig({ models: [ARTICLES] }))).toEqual({
      table: "articles",
      primaryKey: "id",
      field: "headline",
      select: "id, headline",
    })
  })

  it("prefers title then name, then list columns before the first field", () => {
    const titled = testModel({
      tableName: "articles",
      fields: [testField({ name: "id" }), testField({ name: "name" }), testField({ name: "title" })],
    })
    expect(sampleQueryOf(testConfig({ models: [titled] }))?.field).toBe("title")

    const named = testModel({
      tableName: "authors",
      fields: [testField({ name: "id" }), testField({ name: "name" })],
    })
    expect(sampleQueryOf(testConfig({ models: [named] }))?.field).toBe("name")

    const listed = testModel({
      tableName: "articles",
      fields: [testField({ name: "id" }), testField({ name: "slug" }), testField({ name: "headline" })],
      listColumns: ["id", "slug"],
    })
    expect(sampleQueryOf(testConfig({ models: [listed] }))?.field).toBe("slug")
  })

  it("does not repeat the primary key in the select when it is also the only field", () => {
    const keyed = testModel({
      tableName: "settings",
      primaryKey: "id",
      fields: [testField({ name: "id" })],
    })
    expect(sampleQueryOf(testConfig({ models: [keyed] }))?.select).toBe("id")
  })
})
