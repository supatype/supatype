/**
 * The cron dialect a timed job may use: the standard five fields (minute, hour, day of month, month,
 * day of week), read in UTC. Each field is `*`, a number, a range `a-b`, or a comma list of those, and
 * `*` or a range may take a step (`*` then `/n`, `a-b` then `/n`). Numbers only: no month or weekday
 * names, no `@daily` style macros, no seconds field, no `?`, `L`, `W` or `#`. Sunday is 0 or 7.
 *
 * The server reads the same dialect (internal/schedules/cron.go), so this check and its parser agree
 * on what is accepted: a push never passes an expression the server would refuse.
 */

interface CronField {
  name: string
  min: number
  max: number
}

const CRON_FIELDS: readonly CronField[] = [
  { name: "minute", min: 0, max: 59 },
  { name: "hour", min: 0, max: 23 },
  { name: "day of month", min: 1, max: 31 },
  { name: "month", min: 1, max: 12 },
  { name: "day of week", min: 0, max: 7 },
]

const WHOLE_NUMBER = /^\d{1,4}$/

/** Why `part` (one comma-separated piece of a field) is not valid, or undefined when it is. */
function partProblem(part: string, field: CronField): string | undefined {
  const [body = "", step, ...extra] = part.split("/")
  if (extra.length > 0) return `"${part}" has more than one "/"`
  if (step !== undefined && (!WHOLE_NUMBER.test(step) || Number(step) < 1)) return `"${part}" has a step that is not a whole number of at least 1`
  if (body === "*") return undefined
  const bounds = body.split("-")
  if (bounds.length > 2 || !bounds.every((bound) => WHOLE_NUMBER.test(bound))) return `"${part}" is not a number, a range or "*"`
  const [low = 0, high = low] = bounds.map(Number)
  if (bounds.length === 1 && step !== undefined) return `"${part}" has a step on a single number; use a range or "*"`
  if (low < field.min || high > field.max) return `"${part}" is outside ${field.min} to ${field.max}`
  return low > high ? `"${part}" is a range that runs backwards` : undefined
}

/** Why the one field is not valid, or undefined when it is. */
function fieldProblem(text: string, field: CronField): string | undefined {
  for (const part of text.split(",")) {
    const problem = partProblem(part, field)
    if (problem !== undefined) return `${field.name}: ${problem}`
  }
  return undefined
}

/** What is wrong with `expression` as a cron expression, or undefined when it parses. */
export function cronProblem(expression: string): string | undefined {
  const fields = expression.trim().split(/\s+/)
  if (fields.length !== CRON_FIELDS.length) {
    return `has ${fields.length} field${fields.length === 1 ? "" : "s"}; it takes five (minute hour day-of-month month day-of-week)`
  }
  for (const [index, text] of fields.entries()) {
    const field = CRON_FIELDS[index]
    if (field === undefined) continue
    const problem = fieldProblem(text, field)
    if (problem !== undefined) return problem
  }
  return undefined
}
