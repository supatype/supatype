import { describe, expect, it } from "vitest"
import {
  accessChecks,
  graphqlSchemaCheck,
  serviceRoleAccessCheck,
  type ServiceRoleAccess,
} from "../src/db-preflight-access.js"
import type { QueryFn } from "../src/db-preflight-query.js"

const granted: ServiceRoleAccess = { creator: "app", schema: true, objects: true, later: true, grantable: true }

/** Answers the two probes, and records which schema or role each asked about. */
function fake(access: ServiceRoleAccess, found: boolean): { q: QueryFn; asked: unknown[][] } {
  const asked: unknown[][] = []
  const q: QueryFn = async (sql, params = []) => {
    asked.push(params)
    return sql.includes("AS grantable") ? [{ ...access }] : [{ found }]
  }
  return { q, asked }
}

describe("the schema PostgREST serves GraphQL from", () => {
  it("passes when it is there", () => {
    expect(graphqlSchemaCheck(true, false)).toMatchObject({ severity: "pass" })
  })

  it("is a failure --fix can repair when this role may create it", () => {
    const check = graphqlSchemaCheck(false, true)
    expect(check.severity).toBe("fail")
    expect(check.remedy).toContain("CREATE SCHEMA IF NOT EXISTS graphql_public;")
    expect(check.remedyNeedsOperator).toBeUndefined()
    expect(check.widensAccess).toBeUndefined()
  })

  it("is the operator's to repair when it may not", () => {
    expect(graphqlSchemaCheck(false, false).remedyNeedsOperator).toBe(true)
  })
})

describe("service_role's access to the managed schema", () => {
  it("passes, with nothing to apply, when all of it is granted", () => {
    const check = serviceRoleAccessCheck("public", granted)
    expect(check.severity).toBe("pass")
    expect(check.remedy).toBeUndefined()
  })

  it.each([
    ["schema", "the schema"],
    ["objects", "some of its tables or sequences"],
    ["later", "tables created later"],
  ] as const)("names what is lacking: %s", (key, words) => {
    const check = serviceRoleAccessCheck("public", { ...granted, [key]: false })
    expect(check.severity).toBe("degrade")
    expect(check.detail).toBe(`no access to ${words}`)
  })

  // It reaches tables Supatype did not create, so --fix has to ask.
  it("marks its fix as widening access", () => {
    expect(serviceRoleAccessCheck("public", { ...granted, objects: false }).widensAccess).toBe(true)
  })

  // Granting on a table somebody else owns fails the whole transaction.
  it("leaves the fix to the operator when this role does not own everything", () => {
    const check = serviceRoleAccessCheck("public", { ...granted, objects: false, grantable: false })
    expect(check.remedyNeedsOperator).toBe(true)
  })

  // Default privileges belong to the role that creates the table, not to whoever runs the statement.
  it("covers what the connected role creates later, whoever runs the fix", () => {
    const { remedy } = serviceRoleAccessCheck("public", { ...granted, later: false, grantable: false })
    expect(remedy).toContain('ALTER DEFAULT PRIVILEGES FOR ROLE "app" IN SCHEMA "public" GRANT ALL ON TABLES')
    expect(remedy).toContain('ALTER DEFAULT PRIVILEGES FOR ROLE "app" IN SCHEMA "public" GRANT ALL ON SEQUENCES')
  })

  it("quotes the schema's name in every statement", () => {
    const { remedy = "" } = serviceRoleAccessCheck('we"ird', { ...granted, schema: false })
    const statements = remedy.split("\n")
    expect(statements).toHaveLength(5)
    for (const statement of statements) expect(statement).toContain('SCHEMA "we""ird"')
  })
})

describe("accessChecks()", () => {
  it("asks about the managed schema, not public", async () => {
    const { q, asked } = fake({ ...granted, later: false }, true)
    const checks = await accessChecks(q, { schema: "shop", servesGraphql: true, canCreate: true })
    expect(checks.map((c) => [c.id, c.severity])).toEqual([
      ["graphql-schema", "pass"],
      ["service-role-access", "degrade"],
    ])
    expect(asked).toContainEqual(["shop"])
  })

  it("does not ask for a GraphQL schema the project does not serve", async () => {
    const { q } = fake(granted, false)
    const checks = await accessChecks(q, { schema: "public", servesGraphql: false, canCreate: true })
    expect(checks.map((c) => c.id)).toEqual(["service-role-access"])
  })
})
