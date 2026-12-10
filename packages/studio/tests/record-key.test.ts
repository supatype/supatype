import { describe, expect, it } from "vitest"
import {
  idLabel,
  keySelect,
  recordHref,
  recordIdFromSegments,
  recordIdOf,
  recordPath,
  recordRouteOf,
  recordVersionsHref,
  whereAnyRecord,
  whereRecord,
} from "../src/lib/record-key.js"
import { duplicateValues } from "../src/lib/publishing.js"
import { testModel } from "./support.js"

const SINGLE = testModel({ name: "Post", primaryKey: "id" })
const COMPOSITE = testModel({ name: "Membership", primaryKey: "org", primaryKeyColumns: ["org", "seat"] })

/** A query that records the filters put on it. */
class Recorder {
  readonly calls: string[] = []
  eq(column: string, value: unknown): this { this.calls.push(`eq ${column} ${String(value)}`); return this }
  is(column: string, value: null | boolean): this { this.calls.push(`is ${column} ${String(value)}`); return this }
  in(column: string, values: unknown[]): this { this.calls.push(`in ${column} ${values.join("|")}`); return this }
  or(filters: string): this { this.calls.push(`or ${filters}`); return this }
}

describe("naming a record", () => {
  it("is the key's value for a one-field key, as it always was", () => {
    expect(recordIdOf(SINGLE, { id: "p1", title: "x" })).toBe("p1")
    expect(recordHref(SINGLE, "p1")).toBe("/models/Post/p1")
    expect(whereRecord(new Recorder(), SINGLE, "p1").calls).toEqual(["eq id p1"])
    expect(keySelect(SINGLE)).toBe("id")
  })

  it("separates two rows that share the first key field", () => {
    const a = recordIdOf(COMPOSITE, { org: "acme", seat: "1" })
    const b = recordIdOf(COMPOSITE, { org: "acme", seat: "2" })
    expect(a).not.toBe(b)
  })

  it("filters on every key field", () => {
    const id = recordIdOf(COMPOSITE, { org: "acme", seat: 3 })
    expect(whereRecord(new Recorder(), COMPOSITE, id).calls).toEqual(["eq org acme", "eq seat 3"])
    expect(keySelect(COMPOSITE)).toBe("org,seat")
  })

  it("filters on any of several records by every key field of each", () => {
    const ids = [{ org: "acme", seat: "1" }, { org: "a,b", seat: "2" }].map((r) => recordIdOf(COMPOSITE, r))
    expect(whereAnyRecord(new Recorder(), COMPOSITE, ids).calls).toEqual(['or and(org.eq."acme",seat.eq."1"),and(org.eq."a,b",seat.eq."2")'])
    expect(whereAnyRecord(new Recorder(), SINGLE, ["p1", "p2"]).calls).toEqual(["in id p1|p2"])
  })

  it("reads a composite id as unusable when it does not fit the key", () => {
    expect(idLabel(COMPOSITE, "acme")).toBe("acme")
  })

  it("never lets an id that does not fit the key widen a filter", () => {
    // Anything but the one record would be a wider write or delete. A key column is never null, so
    // `is null` on it matches no row.
    for (const bad of ["acme", "", "[]", "[\"acme\"]", "[\"a\",\"b\",\"c\"]", "[1,2]", "{\"org\":\"acme\"}", "not json"]) {
      expect(whereRecord(new Recorder(), COMPOSITE, bad).calls).toEqual(["is org null"])
    }
    expect(whereRecord(new Recorder(), SINGLE, "").calls).toEqual(["is id null"])
  })

  it("drops ids that do not fit from a filter on several, and matches nothing when none fit", () => {
    const good = recordIdOf(COMPOSITE, { org: "acme", seat: "1" })
    expect(whereAnyRecord(new Recorder(), COMPOSITE, ["acme", good]).calls).toEqual(['or and(org.eq."acme",seat.eq."1")'])
    expect(whereAnyRecord(new Recorder(), COMPOSITE, ["acme"]).calls).toEqual(["is org null"])
    expect(whereAnyRecord(new Recorder(), COMPOSITE, []).calls).toEqual(["is org null"])
  })

  it("makes no id from a row whose key is not loaded, never the text \"undefined\"", () => {
    for (const row of [{}, { org: "acme" }, { org: "acme", seat: null }, { org: undefined, seat: "1" }]) {
      expect(recordIdOf(COMPOSITE, row)).toBe("")
    }
    expect(recordIdOf(SINGLE, {})).toBe("")
    expect(recordIdOf(SINGLE, { id: null })).toBe("")
    expect(recordIdOf(SINGLE, { id: 0 })).toBe("0")
    expect(recordIdOf(COMPOSITE, { org: "", seat: 0 })).toBe('["","0"]')
  })

  it("shows people the values, not the encoding", () => {
    expect(idLabel(COMPOSITE, recordIdOf(COMPOSITE, { org: "acme", seat: "3" }))).toBe("acme / 3")
  })
})

describe("a record's URL", () => {
  it("has one encoded segment per key field, in declared order", () => {
    const id = recordIdOf(COMPOSITE, { org: "acme", seat: "3" })
    expect(recordPath(COMPOSITE, id)).toBe("acme/3")
    expect(recordHref(COMPOSITE, id)).toBe("/models/Membership/acme/3")
  })

  it("round-trips values with slashes, spaces and percent signs", () => {
    const row = { org: "a/b c", seat: "100%" }
    const href = recordHref(COMPOSITE, recordIdOf(COMPOSITE, row))
    expect(href).toBe("/models/Membership/a%2Fb%20c/100%25")
    expect(recordRouteOf(COMPOSITE, href)).toEqual({ id: recordIdOf(COMPOSITE, row), versions: false })
  })

  it("reads the history of a record", () => {
    expect(recordRouteOf(COMPOSITE, "/models/Membership/acme/3/versions")).toEqual({ id: recordIdOf(COMPOSITE, { org: "acme", seat: "3" }), versions: true })
    expect(recordRouteOf(SINGLE, "/models/Post/p1/versions")).toEqual({ id: "p1", versions: true })
    expect(recordRouteOf(SINGLE, "/models/Post/p1")).toEqual({ id: "p1", versions: false })
    expect(recordRouteOf(SINGLE, "/models/Post/p1/")).toEqual({ id: "p1", versions: false })
  })

  it("names no record when the segments do not fit the key", () => {
    expect(recordRouteOf(COMPOSITE, "/models/Membership/acme")).toBeUndefined()
    expect(recordRouteOf(COMPOSITE, "/models/Membership/acme/3/4")).toBeUndefined()
    expect(recordRouteOf(SINGLE, "/models/Post")).toBeUndefined()
    expect(recordIdFromSegments(SINGLE, ["%E0%A4%A"])).toBeUndefined()
  })
})

describe("duplicating a record", () => {
  it("copies none of the key fields, as it copies none of a one-field key", () => {
    const row = { org: "acme", seat: "3", role: "admin", created_at: "now" }
    expect(duplicateValues(COMPOSITE, row)).toEqual({ role: "admin" })
    expect(duplicateValues(SINGLE, { id: "p1", title: "x" })).toEqual({ title: "x" })
  })
})

describe("a record's version history URL", () => {
  it("is the record's URL and /versions, and reads back as the same record", () => {
    const id = recordIdOf(COMPOSITE, { org: "a/b", seat: "3" })
    expect(recordVersionsHref(COMPOSITE, id)).toBe("/models/Membership/a%2Fb/3/versions")
    expect(recordRouteOf(COMPOSITE, recordVersionsHref(COMPOSITE, id))).toEqual({ id, versions: true })
    expect(recordVersionsHref(SINGLE, "p1")).toBe("/models/Post/p1/versions")
  })
})
