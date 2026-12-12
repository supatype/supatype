import { describe, expect, it } from "vitest"
import { describeCron, describeEvery, describeSchedule, formatDuration, formatUtc } from "../src/lib/schedule-words.js"

describe("an interval in words", () => {
  it.each([
    [60, "every minute"],
    [300, "every 5 minutes"],
    [3_600, "every hour"],
    [21_600, "every 6 hours"],
    [86_400, "every day"],
    [172_800, "every 2 days"],
    [90, "every 90 seconds"],
  ])("%i seconds is %s", (seconds, words) => {
    expect(describeEvery(seconds)).toBe(words)
  })
})

describe("a cron expression in words", () => {
  it.each([
    ["0 3 * * *", "at 03:00 UTC every day"],
    ["30 14 * * *", "at 14:30 UTC every day"],
    ["* * * * *", "every minute"],
    ["*/15 * * * *", "every 15 minutes"],
    ["0 * * * *", "at the start of every hour"],
    ["20 * * * *", "at minute 20 of every hour"],
    ["0 9 1 * *", "at 09:00 UTC on day 1 of every month"],
    ["0 9 * * 1", "at 09:00 UTC every Monday"],
    ["0 9 * * 7", "at 09:00 UTC every Sunday"],
  ])("%s is %s", (expression, words) => {
    expect(describeCron(expression)).toBe(words)
  })

  it.each(["0 9 * * 1-5", "0 9 1 6 *", "*/7 3 * * *", "0 9 * *", "0 25 * * *"])("shows %s as the expression when it has no simple wording", (expression) => {
    expect(describeCron(expression)).toBe(`cron ${expression} (UTC)`)
  })
})

describe("a job's schedule", () => {
  it("is the interval or the cron expression, whichever it has", () => {
    expect(describeSchedule({ everySeconds: 300 })).toBe("every 5 minutes")
    expect(describeSchedule({ cron: "0 3 * * *" })).toBe("at 03:00 UTC every day")
    expect(describeSchedule({})).toBe("no schedule")
  })
})

describe("times and durations", () => {
  it("shows a moment as UTC to the second, and an unreadable one as it came", () => {
    expect(formatUtc("2026-12-12T10:01:00Z")).toBe("2026-12-12 10:01:00 UTC")
    expect(formatUtc("not a time")).toBe("not a time")
  })

  it.each([
    [850, "850 ms"],
    [1_200, "1.2 s"],
    [125_000, "2 min 5 s"],
    [119_700, "2 min 0 s"],
  ])("%i ms is %s", (ms, words) => {
    expect(formatDuration(ms)).toBe(words)
  })
})
