// @vitest-environment jsdom
import React from "react"
import { MemoryRouter } from "react-router-dom"
import { describe, expect, it, vi } from "vitest"
import { AdminClientContext } from "../src/hooks/useAdminClient.js"
import { AdminConfigContext } from "../src/hooks/useAdminConfig.js"
import { PlatformCtx } from "../src/hooks/usePlatform.js"
import type { JobEntry, JobListing, LastRun } from "../src/lib/schedules-admin.js"
import { ScheduledJobs } from "../src/views/ScheduledJobs.js"
import { act, button, findButton, isolateEachTest, mount, settle, testClient, testConfig } from "./support.js"

/**
 * The Scheduled Jobs page lists each job with its schedule in words, its next run and how it last went,
 * and Run now makes one call through the admin API and shows what came back.
 */

const CLIENT = testClient({ url: "http://localhost:8000/studio/proxy", token: "token", serviceRoleKey: "service" })

const NEVER_RUN: JobEntry = {
  name: "poll", function: "poll-stock", everySeconds: 300, timeoutMs: 10_000,
  next: "2026-12-12T10:05:00Z", last: null,
}
const NIGHTLY: JobEntry = {
  name: "nightly", function: "report", cron: "0 3 * * *", timeoutMs: 10_000, next: "2026-12-13T03:00:00Z",
  last: { outcome: "rejected", status: 403, trigger: "timer", at: "2026-12-12T03:00:00Z", durationMs: 850 },
}

interface Call { method: string; path: string }

interface Server {
  listing: () => Response
  run: (name: string) => Response
  calls: Call[]
}

/** A server whose list and run answers the test sets; every request is recorded. */
function serving(overrides: Partial<Server> = {}): Server {
  const server: Server = {
    listing: () => Response.json({ leader: true, jobs: [NEVER_RUN, NIGHTLY] } satisfies JobListing),
    run: () => Response.json({ result: ranOk }),
    calls: [],
    ...overrides,
  }
  vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(input instanceof Request ? input.url : String(input))
    const path = url.pathname.replace(/^.*\/admin\/v1\/schedules/, "")
    const method = init?.method ?? "GET"
    server.calls.push({ method, path })
    const run = /^\/([^/]+)\/run$/.exec(path)
    return run === null ? server.listing() : server.run(decodeURIComponent(run[1] ?? ""))
  })
  return server
}

const ranOk: LastRun = { outcome: "ok", trigger: "manual", at: "2026-12-12T10:02:00Z", durationMs: 1200 }

isolateEachTest()

async function show(): Promise<HTMLElement> {
  const view = await mount(
    <MemoryRouter initialEntries={["/jobs"]}>
      <PlatformCtx.Provider value={{ platformUrl: undefined, projectRef: undefined }}>
        <AdminConfigContext.Provider value={testConfig()}>
          <AdminClientContext.Provider value={CLIENT}>
            <ScheduledJobs />
          </AdminClientContext.Provider>
        </AdminConfigContext.Provider>
      </PlatformCtx.Provider>
    </MemoryRouter>,
  )
  await settle()
  return view.container
}

const textOf = (el: HTMLElement): string => el.textContent ?? ""

describe("the job list", () => {
  it("shows each job's function, schedule in words, next run and last result", async () => {
    serving()
    const text = textOf(await show())
    expect(text).toContain("poll-stock")
    expect(text).toContain("every 5 minutes")
    expect(text).toContain("2026-12-12 10:05:00 UTC")
    expect(text).toContain("No run since the server started")
    expect(text).toContain("at 03:00 UTC every day")
    expect(text).toContain("rejected 403")
    expect(text).toContain("2026-12-12 03:00:00 UTC, 850 ms, timer")
  })

  it("asks the admin API as the signed-in user", async () => {
    const server = serving()
    await show()
    expect(server.calls[0]).toEqual({ method: "GET", path: "" })
  })

  it("reports a refused list with its status and the server's words, not as no jobs", async () => {
    serving({ listing: () => Response.json({ error: "service role key required" }, { status: 401, statusText: "Unauthorized" }) })
    const text = textOf(await show())
    expect(text).toContain("401")
    expect(text).toContain("service role key required")
    expect(text).not.toContain("No scheduled jobs")
  })

  it("says there are no jobs when the server lists none", async () => {
    serving({ listing: () => Response.json({ leader: true, jobs: [] }) })
    expect(textOf(await show())).toContain("No scheduled jobs")
  })

  it("tells a reader on a replica that does not keep the clock whose results they see", async () => {
    serving({ listing: () => Response.json({ leader: false, jobs: [NEVER_RUN] }) })
    expect(textOf(await show())).toContain("does not keep the clock")
  })

  it("says why jobs are off and does not offer Run now", async () => {
    serving({ listing: () => Response.json({ leader: false, off: "no database DSN to elect a leader in", jobs: [{ ...NEVER_RUN, next: null }] }) })
    const container = await show()
    expect(textOf(container)).toContain("Timed jobs are off on this server: no database DSN")
    expect(textOf(container)).toContain("not scheduled")
    expect(button(container, "Run now").disabled).toBe(true)
  })
})

describe("Run now", () => {
  it("posts to the job's run route and shows the result the server then lists", async () => {
    let listed = 0
    const server = serving({
      listing: () => Response.json({ leader: true, jobs: [listed++ === 0 ? NEVER_RUN : { ...NEVER_RUN, last: ranOk }] }),
    })
    const container = await show()
    await act(() => { button(container, "Run now").click() })
    await settle()
    expect(server.calls.filter((c) => c.method === "POST")).toEqual([{ method: "POST", path: "/poll/run" }])
    expect(textOf(container)).toContain("2026-12-12 10:02:00 UTC, 1.2 s, run now")
    expect(findButton(container, "Run now")?.disabled).toBe(false)
  })

  it("reports a refused run instead of showing nothing", async () => {
    serving({ run: () => Response.json({ error: "timed jobs are off on this server" }, { status: 503, statusText: "Service Unavailable" }) })
    const container = await show()
    await act(() => { button(container, "Run now").click() })
    await settle()
    expect(textOf(container)).toContain("Could not run poll")
    expect(textOf(container)).toContain("503")
  })
})
