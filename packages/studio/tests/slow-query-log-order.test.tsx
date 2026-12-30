// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest"
import React, { act } from "react"
import { createRoot, type Root } from "react-dom/client"
import { SlowQueryLog, type SlowQueryLogProps } from "../src/components/monitoring/SlowQueryLog.js"

/**
 * The slow query log reads through the reader function the database exposes, ordered by the
 * column it is sorted by, and passes it validated numbers.
 */

let root: Root | null = null
let container: HTMLElement
let sqls: string[] = []

const row = { query_id: "1", query: "select 1", calls: 1, total_time_ms: 1, mean_time_ms: 1, max_time_ms: 1, rows: 1, time_pct: 1 }

afterEach(() => {
  act(() => root?.unmount())
  root = null
  container?.remove()
})

async function renderSlowLog(props: Omit<Partial<SlowQueryLogProps>, "onRunQuery"> = {}): Promise<void> {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true
  sqls = []
  container = document.createElement("div")
  document.body.appendChild(container)
  root = createRoot(container)
  const run = async (sql: string) => {
    sqls.push(sql)
    return { rows: [row] }
  }
  await act(async () => root!.render(<SlowQueryLog onRunQuery={run} refreshIntervalSeconds={0} {...props} />))
  for (let i = 0; i < 3; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)) })
}

describe("the slow query log", () => {
  it("asks the database for the top queries through the reader function by the sorted column", async () => {
    await renderSlowLog()
    const initial = sqls.at(-1) ?? ""
    expect(initial).toContain("public.supatype_slow_query_statements(1000, 50)")
    expect(initial).toMatch(/ORDER BY total_time_ms DESC/)
    expect(initial).not.toMatch(/FROM pg_stat_statements/)
    const mean = Array.from(container.querySelectorAll("th")).find((th) => th.textContent?.startsWith("Mean"))
    await act(async () => mean?.querySelector("button")?.click())
    for (let i = 0; i < 3; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)) })
    expect(sqls.at(-1)).toMatch(/ORDER BY mean_time_ms DESC/)
  })

  it("clamps the threshold and limit passed to the reader function", async () => {
    await renderSlowLog({ minDurationMs: -25, limit: 9000 })
    expect(sqls.at(-1)).toContain("public.supatype_slow_query_statements(0, 500)")
  })

  it("uses safe bounds when the threshold or limit is not finite", async () => {
    await renderSlowLog({ minDurationMs: Number.NaN, limit: Number.POSITIVE_INFINITY })
    expect(sqls.at(-1)).toContain("public.supatype_slow_query_statements(0, 50)")
  })
})
