import { afterEach, describe, expect, it } from "vitest"
import { RlsFilter } from "../src/rls.js"
import type { JwtClaims } from "../src/auth.js"
import type { TableShape } from "../src/table-catalog.js"
import type { WalChange } from "../src/types.js"

/**
 * F2: an UPDATE's old row (`payload.old`) must be judged against the same read predicate as the
 * new one before its previous values go out.
 *
 * Row visibility for a tier-1 UPDATE is decided on the new row alone. A row updated INTO a
 * subscriber's visibility (an ownership or tenant flip) therefore used to deliver, in `payload.old`,
 * the values it held while the subscriber could not read it. These tests drive the judge with a
 * stubbed catalog and connection pool, so they need no database: the first proves the old values
 * are withheld once the old row fails the predicate, the second proves the old row is kept when it
 * passes (the ordinary case).
 */

const filters: RlsFilter[] = []
afterEach(async () => {
  for (const filter of filters.splice(0)) await filter.shutdown()
})

/** One query the judge ran against the stubbed connection. */
interface Query {
  sql: string
  params: readonly unknown[]
}

/** A stubbed row-predicate verdict for the old tuple: `true` visible, `false` not. */
type OldRowVisible = boolean

const SHAPE: TableShape = {
  columns: ["id", "owner", "body"],
  primaryKey: ["id"],
  readPredicate: { schema: "public", name: "can_read_posts" },
  replicaIdentityFull: true,
}

/**
 * A filter whose catalog reports one unmasked table with a read predicate, and whose pool answers
 * a fixed script: the new-row re-select is visible, the new-row predicate is allowed, and the
 * old-row predicate returns `oldVisible`.
 */
function filterWith(oldVisible: OldRowVisible): { filter: RlsFilter; queries: Query[] } {
  const queries: Query[] = []
  const answer = (query: Query): { rows: unknown[] } => {
    queries.push(query)
    if (query.sql.includes("jsonb_populate_record") && query.sql.includes("AS visible")) {
      const record: unknown = JSON.parse(String(query.params[0]))
      const owner = typeof record === "object" && record !== null && "owner" in record ? record.owner : undefined
      return { rows: [{ visible: oldVisible || owner === "alice" }] }
    }
    if (query.sql.includes(" FROM ") && query.sql.includes("LIMIT 1")) {
      return { rows: [{}] } // new row is visible to the subscriber
    }
    return { rows: [] } // BEGIN, set_config, COMMIT, ROLLBACK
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

/** An UPDATE whose old row belonged to bob and whose new row belongs to alice. */
function ownerFlip(): WalChange {
  return {
    schema: "public",
    table: "posts",
    event: "UPDATE",
    newRecord: { id: "p1", owner: "alice", body: "shared later" },
    oldRecord: { id: "p1", owner: "bob", body: "bob-private-draft" },
    exactColumns: {},
    columnTypes: {},
    commitTimestamp: new Date().toISOString(),
  }
}

describe("an UPDATE's old row is judged before payload.old is delivered", () => {
  it("withholds the old row when the subscriber could not have read it", async () => {
    const { filter, queries } = filterWith(false)
    const sent = await filter.visibleChange(alice, ownerFlip())

    // The change still reaches the subscriber: the new row is theirs to see.
    expect(sent).not.toBeNull()
    expect(sent?.newRecord).toEqual({ id: "p1", owner: "alice", body: "shared later" })
    // But the previous owner's values must not: the old row is withheld whole.
    expect(sent?.oldRecord).toBeNull()
    // The leak is exactly the old values; prove none of them rode along.
    expect(JSON.stringify(sent)).not.toContain("bob-private-draft")
    expect(JSON.stringify(sent)).not.toContain("bob")
    // And it was withheld because the old row was judged, not by chance.
    expect(queries.some((q) => q.sql.includes("jsonb_populate_record"))).toBe(true)
  })

  it("keeps the old row when the subscriber could have read it", async () => {
    const { filter } = filterWith(true)
    const sent = await filter.visibleChange(alice, ownerFlip())

    expect(sent?.newRecord).toEqual({ id: "p1", owner: "alice", body: "shared later" })
    expect(sent?.oldRecord).toEqual({ id: "p1", owner: "bob", body: "bob-private-draft" })
  })
})
