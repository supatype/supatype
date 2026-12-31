import { afterEach, describe, expect, it } from "vitest"
import { RlsFilter } from "../src/rls.js"
import type { JwtClaims } from "../src/auth.js"
import type { TableShape } from "../src/table-catalog.js"
import type { WalChange } from "../src/types.js"

/**
 * A tier 1 INSERT or UPDATE is judged on the row the WAL carries, not only on the row as it is now.
 * A row written hidden and made visible later must not deliver its earlier values.
 */

const filters: RlsFilter[] = []
afterEach(async () => {
  for (const filter of filters.splice(0)) await filter.shutdown()
})

interface Query {
  sql: string
  params: readonly unknown[]
}

const SHAPE: TableShape = {
  columns: ["id", "owner", "body"],
  primaryKey: ["id"],
  readPredicate: { schema: "public", name: "can_read_posts" },
  replicaIdentityFull: true,
}

/** A filter whose current-row re-select says visible and whose WAL predicate answers `walVisible`. */
function filterWith(walVisible: boolean): { filter: RlsFilter; queries: Query[] } {
  const queries: Query[] = []
  const answer = (query: Query): { rows: unknown[] } => {
    queries.push(query)
    if (query.sql.includes("jsonb_populate_record") && query.sql.includes("AS visible")) {
      return { rows: [{ visible: walVisible }] }
    }
    if (query.sql.includes(" FROM ") && query.sql.includes("LIMIT 1")) {
      return { rows: [{}] }
    }
    return { rows: [] }
  }
  const client = {
    query: (sql: string, params: readonly unknown[] = []) => Promise.resolve(answer({ sql, params })),
    release: () => undefined,
  }
  const pool = {
    connect: () => Promise.resolve(client),
    end: () => Promise.resolve(),
    on: () => undefined,
  }

  const filter = new RlsFilter("postgresql://nobody:nothing@127.0.0.1:1/none")
  filters.push(filter)
  Object.assign(filter, {
    pool,
    fieldMasks: { tier: async () => "extension", readMasks: async () => new Map(), invalidate: () => undefined },
    tables: { shape: async () => SHAPE, invalidate: () => undefined },
  })
  return { filter, queries }
}

const alice = { sub: "alice", role: "authenticated" } as JwtClaims

function change(event: "INSERT" | "UPDATE"): WalChange {
  return {
    schema: "public",
    table: "posts",
    event,
    newRecord: { id: "p1", owner: "bob", body: "earlier hidden body" },
    oldRecord: event === "UPDATE" ? { id: "p1", owner: "bob", body: "earlier hidden body" } : null,
    exactColumns: {},
    columnTypes: {},
    commitTimestamp: new Date().toISOString(),
  }
}

describe("a tier 1 change is judged on the WAL row", () => {
  it.each(["INSERT", "UPDATE"] as const)("withholds a %s the WAL predicate refuses", async (event) => {
    const { filter, queries } = filterWith(false)
    const sent = await filter.visibleChange(alice, change(event))

    expect(sent).toBeNull()
    expect(queries.some((q) => q.sql.includes("jsonb_populate_record"))).toBe(true)
  })

  it("delivers a row both the current row and the WAL predicate allow", async () => {
    const { filter } = filterWith(true)
    const sent = await filter.visibleChange(alice, change("INSERT"))

    expect(sent?.newRecord).toEqual({ id: "p1", owner: "bob", body: "earlier hidden body" })
  })
})
