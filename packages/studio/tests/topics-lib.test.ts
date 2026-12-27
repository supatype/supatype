import { describe, expect, it } from "vitest"
import {
  NO_EVENT_FILTERS,
  buildGroups,
  displayTopic,
  eventConditions,
  eventsSql,
  healthProblems,
  mapHealth,
  mapPartition,
  topicKey,
} from "../src/lib/topics.js"
import { formatElapsed } from "../src/lib/elapsed.js"

describe("event filters", () => {
  it("quote a key that carries a quote, so it cannot end the literal", () => {
    expect(eventConditions({ ...NO_EVENT_FILTERS, key: "o'1; DROP TABLE x" })).toEqual(["key = 'o''1; DROP TABLE x'"])
  })

  it("leave out a band or offset that is not a whole number, and a time that is not one", () => {
    expect(eventConditions({ key: "", band: "1 OR 1=1", fromOffset: "-5", since: "yesterday" })).toEqual([])
  })

  it("read the time as UTC", () => {
    expect(eventConditions({ ...NO_EVENT_FILTERS, since: "2026-12-20T10:30" })).toEqual(["published_at >= '2026-12-20 10:30:00+00'::timestamptz"])
  })

  it("page by 25 from newest", () => {
    const sql = eventsSql({ topic: { schema: "topics", table: "a_q" }, filters: NO_EVENT_FILTERS, page: 2 })
    expect(sql).toContain('FROM "topics"."a_q" ORDER BY published_at DESC, seq DESC LIMIT 25 OFFSET 50')
  })
})

describe("partitions", () => {
  it("drop when their range ended and retention has passed", () => {
    const row = { partition: "p", bound: "FOR VALUES FROM ('2026-12-20 00:00:00+00') TO ('2026-12-21 00:00:00+00')", retention_seconds: "259200" }
    expect(mapPartition(row).dropsAt?.toISOString()).toBe("2026-12-24T00:00:00.000Z")
  })

  it("read a bound with a time zone offset", () => {
    const row = { partition: "p", bound: "FOR VALUES FROM ('2026-12-20 00:00:00+01') TO ('2026-12-21 00:00:00+01')", retention_seconds: "0" }
    expect(mapPartition(row).to?.toISOString()).toBe("2026-12-20T23:00:00.000Z")
  })
})

describe("topic names", () => {
  it("drop pg_topics' queue suffix, and match a declaration to its table", () => {
    expect(displayTopic("order_events_q")).toBe("order_events")
    expect(topicKey("order-events")).toBe(topicKey("order_events_q"))
  })
})

describe("groups", () => {
  it("join a lease to its group by topic spelling, and total the lag", () => {
    const offsets = [
      { topic: "order_events_q", group_name: "fulfilment", band: 0, committed_offset: "1", lag: "2" },
      { topic: "order_events_q", group_name: "fulfilment", band: 1, committed_offset: "5", lag: "3" },
    ]
    const leases = [{ topic: "order-events", group: "fulfilment", holder: "w1", expiresInSeconds: 20 }]
    const [row] = buildGroups(offsets, leases, [])
    expect(row?.lag).toBe(5)
    expect(row?.holder).toBe("w1")
  })
})

describe("durations", () => {
  it.each([[0, "0s"], [90, "1m 30s"], [3720, "1h 2m"], [93_784, "1d 2h"]])("%d seconds reads %s", (seconds, text) => {
    expect(formatElapsed(seconds)).toBe(text)
  })
})

describe("sync stall", () => {
  const base = { schema_name: "topics", topic: "a_q", listener_bound: true, duplicate: false, syncrep_waiting: false, headroom_seconds: "172800", ok: true }

  it("reads the three stall columns when the extension reports them", () => {
    const stalled = mapHealth({ ...base, ok: false, sync_stalled_since: "2026-12-21 09:00:00+00", sync_stalled_at_offset: "42", sync_stalled_error: "lock timeout" })
    expect(stalled.stall).toEqual({ since: "2026-12-21 09:00:00+00", atOffset: 42, error: "lock timeout" })
    expect(healthProblems(stalled)).toEqual(["Sync stalled at offset 42 since 2026-12-21 09:00:00+00: lock timeout"])
  })

  it("has no stall when the columns are null or absent", () => {
    expect(mapHealth({ ...base, sync_stalled_since: null, sync_stalled_at_offset: null, sync_stalled_error: null }).stall).toBeNull()
    expect(mapHealth(base).stall).toBeNull()
  })
})
