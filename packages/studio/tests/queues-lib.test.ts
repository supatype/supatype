import { describe, expect, it } from "vitest"
import { deadIdsSql, deadSql, intervalSeconds, messagesSql } from "../src/lib/queues.js"

describe("the queue SQL", () => {
  it("quotes a name that could end an identifier or a literal", () => {
    const sql = messagesSql(`a"b'c`, 1)
    expect(sql).toContain(`"queues"."a""b'c_q"`)
    expect(sql).toContain(`'queues.a"b''c'`)
    expect(sql).toContain("LIMIT 25 OFFSET 25")
    expect(sql).not.toContain(`'queues.a"b'c'`)
  })

  it("keeps a finished message out: below the window, or in it with no record", () => {
    const sql = messagesSql("jobs", 0)
    expect(sql).toContain("q.log_offset >= coalesce((SELECT min(start_offset)")
    expect(sql).toContain("p.band IS NULL OR q.log_offset IS NULL OR q.log_offset >= p.end_offset OR r.log_offset IS NOT NULL")
  })

  it("pages dead letters and holds the ids to the ones counted", () => {
    expect(deadSql("jobs", 2)).toContain("LIMIT 25 OFFSET 50")
    expect(deadIdsSql("jobs", "2026-12-27 08:00:00+00", 1000)).toContain("archived_at <= '2026-12-27 08:00:00+00'")
  })
})

describe("intervalSeconds", () => {
  it.each([
    ["00:00:30", 30],
    ["01:02:03.5", 3723.5],
    ["2 days 01:00:00", 176_400],
    ["1 day", 86_400],
    ["1 mon 2 days", 2_764_800],
    [null, null],
    ["soon", null],
  ])("reads %s", (text, seconds) => {
    expect(intervalSeconds(text)).toBe(seconds)
  })
})
