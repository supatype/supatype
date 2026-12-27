import { describe, expect, it } from "vitest"
import { CONFIG_SQL, deadIdsSql, deadSql, intervalSeconds, messagesSql } from "../src/lib/queues.js"

describe("the queue SQL", () => {
  it("quotes a name that could end an identifier or a literal", () => {
    const sql = messagesSql(`a"b'c`, 1)
    expect(sql).toContain(`"queues"."a""b'c_q"`)
    expect(sql).toContain(`'queues.a"b''c'`)
    expect(sql).toContain("LIMIT 25 OFFSET 25")
    expect(sql).not.toContain(`'queues.a"b'c'`)
  })

  // Row level security hides the share group from all but the owner's members and the roles it does
  // not apply to. Cloud's SQL editor is one of those and no member of the owner.
  it("calls a queue readable by grants, and by membership or a role row security skips", () => {
    expect(CONFIG_SQL).toContain("has_table_privilege(k.oid, 'SELECT')")
    for (const table of ["share_positions", "share_records", "share_dead", "scheduled"]) expect(CONFIG_SQL).toContain(`'topic.${table}'`)
    expect(CONFIG_SQL).toContain("rolsuper OR rolbypassrls")
    expect(CONFIG_SQL).toContain("pg_has_role(current_user, k.relowner, 'USAGE')")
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
