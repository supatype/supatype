/**
 * A job's schedule in plain words, as the manifest states it: an interval in whole seconds, or a
 * five-field cron expression in UTC. A cron shape this does not recognise is shown as the expression
 * itself, so the page never claims more than the server runs.
 */

const DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"] as const

/** The schedule as the server lists it: exactly one of `everySeconds` and `cron` is set. */
export interface ScheduleSpec {
  everySeconds?: number | undefined
  cron?: string | undefined
}

function plural(count: number, unit: string): string {
  return count === 1 ? `every ${unit}` : `every ${count} ${unit}s`
}

/** "every 5 minutes", "every 6 hours", "every day". */
export function describeEvery(seconds: number): string {
  if (seconds % 86_400 === 0) return plural(seconds / 86_400, "day")
  if (seconds % 3_600 === 0) return plural(seconds / 3_600, "hour")
  if (seconds % 60 === 0) return plural(seconds / 60, "minute")
  return plural(seconds, "second")
}

function whole(field: string, min: number, max: number): number | null {
  if (!/^\d+$/.test(field)) return null
  const n = Number(field)
  return n >= min && n <= max ? n : null
}

function clock(hour: number, minute: number): string {
  return `${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}`
}

/** The steps of `*` `/n` in a minute field, or null when the field is anything else. */
function minuteStep(field: string): number | null {
  const m = /^\*\/(\d+)$/.exec(field)
  const n = m === null ? null : Number(m[1])
  return n !== null && n >= 1 && n <= 59 ? n : null
}

function describeEveryMinuteForms(minute: string, hour: string): string | null {
  if (hour !== "*") return null
  if (minute === "*") return "every minute"
  const step = minuteStep(minute)
  if (step !== null) return plural(step, "minute")
  const at = whole(minute, 0, 59)
  if (at === null) return null
  return at === 0 ? "at the start of every hour" : `at minute ${at} of every hour`
}

function describeDayForms(parts: { time: string; dom: string; month: string; dow: string }): string | null {
  const { time, dom, month, dow } = parts
  if (month !== "*") return null
  if (dom === "*" && dow === "*") return `at ${time} UTC every day`
  const day = whole(dom, 1, 31)
  if (day !== null && dow === "*") return `at ${time} UTC on day ${day} of every month`
  const weekday = whole(dow, 0, 7)
  if (dom === "*" && weekday !== null) return `at ${time} UTC every ${DAYS[weekday % 7]}`
  return null
}

/** A five-field cron expression in plain words, or the expression itself when it has no simple form. */
export function describeCron(expression: string): string {
  const fields = expression.trim().split(/\s+/)
  const raw = `cron ${expression} (UTC)`
  const [minute, hour, dom, month, dow, ...extra] = fields
  if (minute === undefined || hour === undefined || dom === undefined || month === undefined || dow === undefined || extra.length > 0) {
    return raw
  }
  if (dom === "*" && month === "*" && dow === "*") {
    const frequent = describeEveryMinuteForms(minute, hour)
    if (frequent !== null) return frequent
  }
  const m = whole(minute, 0, 59)
  const h = whole(hour, 0, 23)
  if (m === null || h === null) return raw
  return describeDayForms({ time: clock(h, m), dom, month, dow }) ?? raw
}

/** The job's schedule in plain words. */
export function describeSchedule(spec: ScheduleSpec): string {
  if (spec.everySeconds !== undefined && spec.everySeconds > 0) return describeEvery(spec.everySeconds)
  if (spec.cron !== undefined && spec.cron !== "") return describeCron(spec.cron)
  return "no schedule"
}

/** A moment as UTC to the second, "2026-12-12 10:01:00 UTC", the same wherever Studio is opened. */
export function formatUtc(iso: string): string {
  const at = new Date(iso)
  if (Number.isNaN(at.getTime())) return iso
  return `${at.toISOString().slice(0, 19).replace("T", " ")} UTC`
}

/** How long a run took: "850 ms" under a second, "1.2 s" under a minute, "2 min 5 s" beyond. */
export function formatDuration(ms: number): string {
  if (ms < 1_000) return `${ms} ms`
  if (ms < 60_000) return `${(ms / 1_000).toFixed(1)} s`
  const seconds = Math.round(ms / 1_000)
  return `${Math.floor(seconds / 60)} min ${seconds % 60} s`
}
