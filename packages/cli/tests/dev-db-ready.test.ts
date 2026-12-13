import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

/**
 * After `up -d`, `dev` waits for Postgres again, because `up -d` recreates `db` when its definition
 * changed since it was started for the schema push. A wait that runs out has to fail the way every
 * other failed start does. It threw a bare Error instead: the dev session was left held, the db
 * container's logs were not kept, and the message was a stack trace's.
 */

const lines: string[] = []
vi.mock("../src/ui/messages.js", () => ({
  error: (line: string) => lines.push(`error: ${line}`),
  plain: (line?: string) => lines.push(line ?? ""),
}))

const { ProjectDatabaseMissingError, projectDatabaseState, waitForDatabaseAfterUp, waitForFirstDatabaseStart } =
  await import("../src/dev-db-ready.js")

const TIMEOUT = "Compose db service did not become healthy in time"

function steps(wait: () => Promise<void>) {
  const order: string[] = []
  return {
    order,
    waitHealthy: vi.fn(wait),
    dumpLogs: vi.fn(() => {
      order.push("dumpLogs")
    }),
    onFailure: vi.fn(() => {
      order.push("onFailure")
    }),
  }
}

beforeEach(() => {
  lines.length = 0
})
afterEach(() => {
  vi.restoreAllMocks()
})

describe("waiting for Postgres after the stack comes up", () => {
  it("carries on when Postgres answers", async () => {
    const s = steps(async () => {})

    await waitForDatabaseAfterUp(s)

    expect(s.waitHealthy).toHaveBeenCalledTimes(1)
    expect(s.onFailure).not.toHaveBeenCalled()
    expect(s.dumpLogs).not.toHaveBeenCalled()
  })

  it("on a timeout ends the session, keeps the db logs, and exits non-zero saying why", async () => {
    const exit = vi.spyOn(process, "exit").mockImplementation((code) => {
      s.order.push("exit")
      throw new Error(`exit ${String(code)}`)
    })
    const s = steps(async () => {
      throw new Error(TIMEOUT)
    })

    await expect(waitForDatabaseAfterUp(s)).rejects.toThrow("exit 1")

    expect(exit).toHaveBeenCalledWith(1)
    expect(s.order).toEqual(["onFailure", "dumpLogs", "exit"])
    const out = lines.join("\n")
    expect(out).toContain("Postgres did not answer again after the rest of the stack came up")
    expect(out).toContain(TIMEOUT)
  })
})

/**
 * A first start of the `db` volume that dies part way (on a slow machine, pg_ctl gives up on the
 * entrypoint's temporary server after its 60 second default) is restarted by compose onto a data
 * directory that already exists. The image then skips first-time setup, so the project's database
 * is never created, yet the server accepts connections and `pg_isready` passes. Every step after
 * that failed with `database "..." does not exist` and dev went on as if nothing were wrong.
 */
describe("the project's database after Postgres first answers", () => {
  it("reads a missing database from what psql said", () => {
    const stderr =
      'psql: error: connection to server on socket "/var/run/postgresql/.s.PGSQL.5432" failed: ' +
      'FATAL:  database "ztr-smoke" does not exist\n'
    expect(projectDatabaseState({ status: 2, stderr }, "ztr-smoke")).toBe("missing")
  })

  it("is present when psql connected", () => {
    expect(projectDatabaseState({ status: 0, stderr: "" }, "ztr-smoke")).toBe("present")
  })

  it("does not call another database's absence, or any other failure, missing", () => {
    expect(projectDatabaseState({ status: 2, stderr: 'FATAL:  database "other" does not exist' }, "ztr-smoke"))
      .toBe("unknown")
    expect(projectDatabaseState({ status: 2, stderr: "FATAL:  password authentication failed" }, "ztr-smoke"))
      .toBe("unknown")
    expect(projectDatabaseState({ status: null, stderr: "" }, "ztr-smoke")).toBe("unknown")
  })

  it("ends the session, keeps the db logs, and says how to start again when it is missing", async () => {
    const exit = vi.spyOn(process, "exit").mockImplementation((code) => {
      s.order.push("exit")
      throw new Error(`exit ${String(code)}`)
    })
    const s = steps(async () => {
      throw new ProjectDatabaseMissingError("ztr-smoke")
    })

    await expect(waitForFirstDatabaseStart(s)).rejects.toThrow("exit 1")

    expect(exit).toHaveBeenCalledWith(1)
    expect(s.order).toEqual(["onFailure", "dumpLogs", "exit"])
    const out = lines.join("\n")
    expect(out).toContain('the project\'s database "ztr-smoke" does not exist')
    expect(out).toContain("supatype dev --reset-db")
  })

  it("keeps the database's logs for any other failure, and leaves the rest to the caller", async () => {
    const s = steps(async () => {
      throw new Error(TIMEOUT)
    })

    await expect(waitForFirstDatabaseStart(s)).rejects.toThrow(TIMEOUT)
    expect(s.onFailure).not.toHaveBeenCalled()
    expect(s.dumpLogs).toHaveBeenCalledTimes(1)
    expect(s.dumpLogs).toHaveBeenCalledWith(`Postgres did not answer on its first start (${TIMEOUT})`)
  })
})
