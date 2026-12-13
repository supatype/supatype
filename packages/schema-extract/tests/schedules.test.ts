import { describe, expect, it } from "vitest"
import { cronProblem } from "../src/cron-expression.js"
import {
  DEFAULT_SCHEDULE_TIMEOUT_MS,
  everySeconds,
  manifestSchedules,
  scheduleFunctionNames,
  type SchedulesConfig,
} from "../src/schedules-manifest.js"
import { hookDeployMaps, manifestMaps } from "../src/manifest-maps.js"

/**
 * The cron dialect is the one the server's clock reads (internal/schedules/cron.go). What this accepts
 * is what a push may send, so each case here has its twin in that package's tests.
 */
describe("cronProblem", () => {
  it.each([
    "* * * * *",
    "0 3 * * *",
    "*/15 * * * *",
    "0 9-17 * * 1-5",
    "0,30 * * * *",
    "0 0 1 1 *",
    "0 0 * * 7",
    "10-50/10 * * * *",
    "  0   3  *  *  * ",
  ])("accepts %j", (expression) => {
    expect(cronProblem(expression)).toBeUndefined()
  })

  it.each([
    ["", "has 1 field"],
    ["* * * *", "has 4 fields"],
    ["0 0 3 * * *", "has 6 fields"],
    ["@daily", "has 1 field"],
    ["60 * * * *", "minute: "],
    ["* 24 * * *", "hour: "],
    ["* * 0 * *", "day of month: "],
    ["* * 32 * *", "day of month: "],
    ["* * * 13 *", "month: "],
    ["* * * * 8", "day of week: "],
    ["* * * jan *", "month: "],
    ["* * * * mon", "day of week: "],
    ["5-1 * * * *", "runs backwards"],
    ["*/0 * * * *", "step"],
    ["*/x * * * *", "step"],
    ["5/10 * * * *", "step on a single number"],
    ["1,,2 * * * *", "minute: "],
    ["? * * * *", "minute: "],
    ["1-2-3 * * * *", "minute: "],
    ["*/5/5 * * * *", "more than one"],
  ])("refuses %j", (expression, why) => {
    expect(cronProblem(expression)).toContain(why)
  })
})

describe("everySeconds", () => {
  it("reads whole durations as seconds", () => {
    expect([everySeconds("90s"), everySeconds("15m"), everySeconds("6h"), everySeconds("1d")]).toEqual([90, 900, 21600, 86400])
  })

  it("does not read a fraction, a bare number, a negative or another unit", () => {
    for (const bad of ["1.5m", "90", "-5m", "1w", "m", "", 60, null]) expect(everySeconds(bad)).toBeUndefined()
  })
})

const CONFIG: SchedulesConfig = {
  nightly: { function: "nightly-report", cron: "  0  3 * * * " },
  poll: { function: "poll-stock", every: "15m", timeout: 4000 },
  sweep: { function: "nightly-report", every: "2h" },
}

describe("manifestSchedules", () => {
  it("writes every in whole seconds, cron with single spaces and the default timeout", () => {
    expect(manifestSchedules({ schedules: CONFIG })).toEqual({
      nightly: { function: "nightly-report", timeout: DEFAULT_SCHEDULE_TIMEOUT_MS, cron: "0 3 * * *" },
      poll: { function: "poll-stock", timeout: 4000, every: 900 },
      sweep: { function: "nightly-report", timeout: DEFAULT_SCHEDULE_TIMEOUT_MS, every: 7200 },
    })
  })

  it("throws on an every that is not a duration rather than writing a zero", () => {
    // "1.5m" satisfies the config's duration type but is not a whole number of minutes.
    expect(() => manifestSchedules({ schedules: { bad: { function: "f", every: "1.5m" } } })).toThrow(/schedules\.bad\.every is not a duration/)
  })

  it("is empty when the config has no jobs, so the key is removed", () => {
    expect(manifestSchedules({})).toEqual({})
    expect(manifestSchedules({ schedules: {} })).toEqual({})
  })

  it("rides with the other manifest maps and the deploy body's maps", () => {
    expect(manifestMaps({}, { schedules: CONFIG }).schedules).toHaveProperty("poll.every", 900)
    expect(hookDeployMaps({}, { schedules: CONFIG }).schedules).toHaveProperty("nightly.cron", "0 3 * * *")
    expect(hookDeployMaps({}).schedules).toEqual({})
  })

  it("sends the sources and erasure maps in the deploy body, empty when no model declares them", () => {
    expect(hookDeployMaps({ models: [] }).sources).toEqual({})
    expect(hookDeployMaps({ models: [] }).erasure).toEqual({})
    const ast = { models: [{ name: "Product", fields: {}, options: {}, annotations: { db: { tableName: "product" }, platform: { erasure: { personal: ["email"] } } } }] }
    expect(hookDeployMaps(ast).erasure).toEqual({ product: { personal: ["email"] } })
  })
})

describe("scheduleFunctionNames", () => {
  it("lists each function once, sorted", () => {
    expect(scheduleFunctionNames({ schedules: CONFIG })).toEqual(["nightly-report", "poll-stock"])
    expect(scheduleFunctionNames({})).toEqual([])
  })
})
