import fs from "node:fs"
import { describe, expect, it } from "vitest"
import { buildEndpoints } from "../src/views/ModelApiDocs.js"
import { buildEndpointsFromModels } from "../src/views/ApiDocs.js"
import { buildOperations } from "../src/views/ModelGraphQLDocs.js"
import { COMPOSITE_KEY_MODEL as COMPOSITE, SINGLE_KEY_MODEL as SINGLE } from "./docs-key-fixtures.js"

/**
 * An example that addresses one record names every key field. A delete example filtering on the
 * org alone, copied by a reader, deletes every seat of the org.
 */

const queryParams = (params: Array<{ name: string; location: string }>): string[] =>
  params.filter((p) => p.location === "query" && (p.name === "org" || p.name === "seat")).map((p) => p.name)

describe("a model keyed on one field", () => {
  it("has the docs it always had, byte for byte", () => {
    const golden: unknown = JSON.parse(fs.readFileSync("tests/fixtures/single-key-docs.json", "utf8"))
    const now = {
      model: buildEndpoints(SINGLE),
      api: buildEndpointsFromModels([SINGLE]).filter((e) => e.table === "post"),
      graphql: buildOperations(SINGLE),
    }
    expect(JSON.stringify(now, null, 2)).toBe(JSON.stringify(golden, null, 2))
  })
})

describe("the model's REST docs for a model keyed on two fields", () => {
  const endpoints = buildEndpoints(COMPOSITE)
  const one = (summary: string) => endpoints.find((e) => e.summary === summary)

  it("filter the single-record calls on both key fields", () => {
    for (const summary of ["Get Membership", "Update Membership", "Delete Membership"]) {
      expect(queryParams(one(summary)?.params ?? [])).toEqual(["org", "seat"])
    }
  })

  it("chain the SDK filter for every key field", () => {
    expect(one("Delete Membership")?.sdkSnippet).toContain(".delete()\n  .eq('org', ")
    expect(one("Delete Membership")?.sdkSnippet).toMatch(/\.eq\('org', [^)]*\)\n {2}\.eq\('seat', /)
    expect(one("Update Membership")?.sdkSnippet).toMatch(/\.eq\('org', [^)]*\)\n {2}\.eq\('seat', /)
    expect(one("Get Membership")?.sdkSnippet).toMatch(/\.eq\('org', [^)]*\)\n {2}\.eq\('seat', /)
  })

  it("name both fields in the description", () => {
    expect(one("Delete Membership")?.description).toContain("org")
    expect(one("Delete Membership")?.description).toContain("seat")
  })
})

describe("the REST reference for a model keyed on two fields", () => {
  const endpoints = buildEndpointsFromModels([COMPOSITE]).filter((e) => e.table === "membership")

  it("filters the single-record paths and params on both key fields", () => {
    for (const method of ["GET", "PATCH", "DELETE"]) {
      const single = endpoints.filter((e) => e.method === method).at(-1)
      expect(single?.path).toBe("/rest/v1/membership?org=eq.{org}&seat=eq.{seat}")
      expect(queryParams(single?.params ?? [])).toEqual(["org", "seat"])
    }
  })
})

describe("the GraphQL examples for a model keyed on two fields", () => {
  it("filter Get, Update and Delete on both key fields", () => {
    for (const label of ["Get by ID", "Update", "Delete"]) {
      const query = buildOperations(COMPOSITE).find((o) => o.label === label)?.query ?? ""
      expect(query).toMatch(/filter: \{ org: \{ eq: "[^"]*" \}, seat: \{ eq: "[^"]*" \} \}/)
    }
  })
})
