// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest"
import React from "react"
import { MemoryRouter } from "react-router-dom"
import { AdminClientContext } from "../src/hooks/useAdminClient.js"
import { AdminConfigContext } from "../src/hooks/useAdminConfig.js"
import { EditFormLayout } from "../src/components/EditFormLayout.js"
import type { FieldConfig } from "../src/config.js"
import { isolateEachTest, mount, testClient, testConfig, testField } from "./support.js"

/**
 * A many-to-many link is written to the junction when the record is saved, even on a model that
 * keeps drafts, where the record's own fields wait for publish. The field says so, and only there.
 */

isolateEachTest()

const NOTE = "Links are saved straight away. They do not wait for publish."
const CLIENT = testClient({ url: "http://localhost:8000/studio/proxy", token: "token" })

const tags: FieldConfig = testField({
  name: "tags",
  label: "Tags",
  widget: "multirelation",
  options: { target: "tags", displayField: "name", cardinality: "manyToMany", junctionTable: "posts_tags" },
})
const title = testField({ name: "title", label: "Title" })
const comments: FieldConfig = testField({
  name: "comments",
  label: "Comments",
  widget: "multirelation",
  options: { target: "comments", cardinality: "hasMany" },
})

async function openForm(fields: FieldConfig[], draftLinks: boolean): Promise<HTMLElement> {
  vi.stubGlobal("fetch", async () => Response.json([]))
  const { container } = await mount(
    <MemoryRouter>
      <AdminConfigContext.Provider value={testConfig()}>
        <AdminClientContext.Provider value={CLIENT}>
          <EditFormLayout
            mainFields={fields}
            metaFields={[]}
            values={{}}
            onChange={() => undefined}
            keyColumns={["id"]}
            currentLocale="en"
            defaultLocale="en"
            recordSyncKey="1"
            slugFollowSource={false}
            saving={false}
            draftLinks={draftLinks}
          />
        </AdminClientContext.Provider>
      </AdminConfigContext.Provider>
    </MemoryRouter>,
  )
  return container
}

describe("the draft links note", () => {
  it("shows under a many-to-many field when the model keeps drafts", async () => {
    const container = await openForm([title, tags], true)
    expect(container.textContent).toContain(NOTE)
    const group = container.querySelector("[role=group]")
    const hint = container.querySelector(`#${group?.getAttribute("aria-describedby") ?? "none"}`)
    expect(hint?.textContent).toBe(NOTE)
  })

  it("is absent when the model keeps no drafts", async () => {
    const container = await openForm([title, tags], false)
    expect(container.textContent).not.toContain(NOTE)
  })

  it("is absent from fields that are not many-to-many", async () => {
    const container = await openForm([title, comments], true)
    expect(container.textContent).not.toContain(NOTE)
  })
})
