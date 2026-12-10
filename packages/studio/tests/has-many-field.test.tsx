// @vitest-environment jsdom
import React from "react"
import { MemoryRouter } from "react-router-dom"
import { describe, expect, it, vi } from "vitest"
import { AdminClientContext } from "../src/hooks/useAdminClient.js"
import { AdminConfigContext } from "../src/hooks/useAdminConfig.js"
import { FieldWidget } from "../src/widgets/FieldWidget.js"
import { isolateEachTest, mount, settle, testClient, testConfig, testField, testModel } from "./support.js"

/**
 * C25 (fresh-test): a has-many field on the edit form (an author's Posts) said "None selected"
 * while the author had posts. The record holds no column for the relation, so the widget had
 * nothing to show. It now reads the related rows through the other side's foreign key.
 */

isolateEachTest()

const POSTS_FIELD = testField({
  name: "posts",
  label: "Posts",
  widget: "multirelation",
  options: { target: "post", cardinality: "hasMany" },
})
const AUTHOR = testModel({ name: "Author", tableName: "author", fields: [testField({ name: "name" }), POSTS_FIELD] })
const POST = testModel({
  name: "Post",
  tableName: "post",
  fields: [
    testField({ name: "title" }),
    testField({ name: "author_id", widget: "relation", options: { target: "author", cardinality: "belongsTo", foreignKey: "author_id" } }),
  ],
})

let related: URL[] = []

function serve(): void {
  related = []
  vi.stubGlobal("fetch", async (raw: string) => {
    const url = new URL(raw)
    if (!url.pathname.endsWith("/rest/v1/post")) return Response.json([])
    if (url.searchParams.get("author_id") === "eq.a1") {
      related.push(url)
      return Response.json([{ id: "p1" }, { id: "p2" }])
    }
    return Response.json([{ id: "p1", title: "Welcome" }, { id: "p2", title: "Second post" }])
  })
}

async function renderPosts(): Promise<HTMLElement> {
  serve()
  const { container } = await mount(
    <MemoryRouter>
      <AdminConfigContext.Provider value={testConfig({ models: [AUTHOR, POST] })}>
        <AdminClientContext.Provider value={testClient({ url: "http://localhost:8000/studio/proxy", token: "t" })}>
          <FieldWidget config={POSTS_FIELD} value={undefined} onChange={() => undefined} readOnly={false} record={{ id: "a1", name: "Ada" }} />
        </AdminClientContext.Provider>
      </AdminConfigContext.Provider>
    </MemoryRouter>,
  )
  await settle()
  return container
}

describe("a has-many field on the edit form", () => {
  it("shows the rows that point at the record", async () => {
    const container = await renderPosts()
    expect(related).toHaveLength(1)
    expect(container.textContent).toContain("Welcome")
    expect(container.textContent).toContain("Second post")
    expect(container.textContent).not.toContain("None selected")
  })

  it("offers no picker, since the rows belong to the other side", async () => {
    const container = await renderPosts()
    expect([...container.querySelectorAll("button")].some((b) => b.textContent === "Add…")).toBe(false)
  })
})

// ─── keys that are not `id`, and a back pointer through several columns ──────────────────────────

const MEMBERS_FIELD = testField({
  name: "assignments",
  label: "Assignments",
  widget: "multirelation",
  options: { target: "assignment", cardinality: "hasMany" },
})
const MEMBERSHIP = testModel({
  name: "Membership",
  tableName: "membership",
  primaryKey: "org",
  primaryKeyColumns: ["org", "seat"],
  fields: [testField({ name: "org" }), testField({ name: "seat" }), MEMBERS_FIELD],
})
const ASSIGNMENT = testModel({
  name: "Assignment",
  tableName: "assignment",
  primaryKey: "ref",
  fields: [
    testField({ name: "title" }),
    testField({
      name: "membership",
      widget: "relation",
      options: {
        target: "membership",
        cardinality: "belongsTo",
        keyColumns: [
          { column: "org", references: "org", shared: true },
          { column: "membership_seat", references: "seat", shared: false },
        ],
      },
    }),
  ],
})

describe("a has-many field over a composite-key owner", () => {
  it("filters the child rows by every pair of the back pointer and reads them by the child's key", async () => {
    const urls: URL[] = []
    vi.stubGlobal("fetch", async (raw: string) => {
      const url = new URL(raw)
      urls.push(url)
      if (url.searchParams.get("org") === "eq.o1" && url.searchParams.get("membership_seat") === "eq.3") {
        return Response.json([{ ref: "r1" }])
      }
      return Response.json([{ ref: "r1", title: "Review" }])
    })
    const { container } = await mount(
      <MemoryRouter>
        <AdminConfigContext.Provider value={testConfig({ models: [MEMBERSHIP, ASSIGNMENT] })}>
          <AdminClientContext.Provider value={testClient({ url: "http://localhost:8000/studio/proxy", token: "t" })}>
            <FieldWidget config={MEMBERS_FIELD} value={undefined} onChange={() => undefined} readOnly={false} record={{ org: "o1", seat: "3" }} />
          </AdminClientContext.Provider>
        </AdminConfigContext.Provider>
      </MemoryRouter>,
    )
    await settle()
    const related = urls.find((u) => u.searchParams.get("select") === "ref")
    expect(related?.searchParams.get("org")).toBe("eq.o1")
    expect(related?.searchParams.get("membership_seat")).toBe("eq.3")
    expect(container.textContent).toContain("Review")
  })
})
