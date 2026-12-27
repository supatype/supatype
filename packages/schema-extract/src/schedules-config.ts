/**
 * `schedules` in `supatype.config.ts`: timed jobs the server runs by calling a function. The settings
 * and their types are in @supatype/schema-extract, which writes the manifest from them; the checks
 * are here. A job is `{ function, timeout?, every }` or `{ function, timeout?, cron }`.
 *
 * Two kinds of check: the shape of each job when the config is read (`validateSchedules`), and that
 * each job's function is an edge function in the project's functions folder (`validateScheduleFunctions`).
 */
import { relative } from "node:path"
import { isJsonObject, isOneOf, isServedFunction } from "@supatype/shared"
import { cronProblem } from "./cron-expression.js"
import {
  everySeconds,
  MAX_SCHEDULE_EVERY_SECONDS,
  MIN_SCHEDULE_EVERY_SECONDS,
  type ScheduleConfigInput,
} from "./schedules-manifest.js"

export {
  manifestSchedules,
  scheduleFunctionNames,
  type ScheduleConfigEntry,
  type SchedulesConfig,
} from "./schedules-manifest.js"

const SETTINGS = ["function", "timeout", "every", "cron"] as const
const isSetting = isOneOf(SETTINGS)
const JOB_NAME = /^[a-z][a-z0-9_-]{0,63}$/

/** Where a job is in the config, as an error names it: `supatype.config.ts: schedules.nightly`. */
function jobPath(name: string, filename: string): string {
  return `${filename}: schedules.${name}`
}

function checkInterval(name: string, every: unknown, filename: string): void {
  const seconds = everySeconds(every)
  if (seconds === undefined) {
    throw new Error(`${jobPath(name, filename)}.every must be a whole duration such as "90s", "15m", "6h" or "1d", got ${JSON.stringify(every)}`)
  }
  if (seconds < MIN_SCHEDULE_EVERY_SECONDS) {
    throw new Error(`${jobPath(name, filename)}.every must be at least ${MIN_SCHEDULE_EVERY_SECONDS} seconds ("1m"), got ${JSON.stringify(every)}`)
  }
  if (seconds > MAX_SCHEDULE_EVERY_SECONDS) {
    throw new Error(`${jobPath(name, filename)}.every must be at most ${MAX_SCHEDULE_EVERY_SECONDS} seconds (366 days), got ${JSON.stringify(every)}`)
  }
}

function checkCron(name: string, cron: unknown, filename: string): void {
  if (typeof cron !== "string") throw new Error(`${jobPath(name, filename)}.cron must be a string, got ${JSON.stringify(cron)}`)
  const problem = cronProblem(cron)
  if (problem !== undefined) throw new Error(`${jobPath(name, filename)}.cron ${JSON.stringify(cron)}: ${problem}`)
}

function checkJob(name: string, job: Record<string, unknown>, filename: string): void {
  if (!JOB_NAME.test(name)) {
    throw new Error(`${filename}: schedules.${name} is not a job name: lowercase letters, digits, "-" and "_", starting with a letter`)
  }
  for (const key of Object.keys(job)) {
    if (!isSetting(key)) {
      throw new Error(`${jobPath(name, filename)}.${key} is not a setting (${SETTINGS.join(", ")})`)
    }
  }
  if (typeof job["function"] !== "string" || job["function"].trim() === "") {
    throw new Error(`${jobPath(name, filename)}.function must name an edge function (a directory under the functions folder)`)
  }
  const timeout = job["timeout"]
  if (timeout !== undefined && (typeof timeout !== "number" || !Number.isInteger(timeout) || timeout < 1)) {
    throw new Error(`${jobPath(name, filename)}.timeout must be a whole number of milliseconds of at least 1, got ${JSON.stringify(timeout)}`)
  }
  if ((job["every"] === undefined) === (job["cron"] === undefined)) {
    throw new Error(`${jobPath(name, filename)} needs exactly one of every and cron`)
  }
  if (job["every"] !== undefined) checkInterval(name, job["every"], filename)
  else checkCron(name, job["cron"], filename)
}

/** The shape checks for `schedules`, refused when the config is read. */
export function validateSchedules(cfg: Readonly<Record<string, unknown>>, filename: string): void {
  const schedules = cfg["schedules"]
  if (schedules === undefined) return
  if (!isJsonObject(schedules)) throw new Error(`${filename}: schedules must be an object of job name to { function, every } or { function, cron }`)
  for (const [name, job] of Object.entries(schedules)) {
    if (!isJsonObject(job)) throw new Error(`${jobPath(name, filename)} must be an object, as in { function: "nightly", cron: "0 3 * * *" }`)
    checkJob(name, job, filename)
  }
}

/** A setting that names an edge function: `subject` is how a refusal names the setting. */
export interface FunctionReference {
  subject: string
  target: string
}

/**
 * A line for each reference whose function is not an edge function: neither `<functions folder>/<function>/index.ts`
 * nor `<functions folder>/<function>.ts` in any of `functionsDirs` (the folder `supatype functions`
 * and `init` use). Returned rather than thrown so push decides how to stop.
 */
export function missingFunctionLines(references: readonly FunctionReference[], functionsDirs: readonly string[], cwd: string): string[] {
  const where = (functionsDirs[0] === undefined ? "functions" : relative(cwd, functionsDirs[0]) || functionsDirs[0]).replace(/\\/g, "/")
  return references
    .filter(({ target }) => !functionsDirs.some((dir) => isServedFunction(dir, target)))
    .map(({ subject, target }) => `  ${subject} → "${target}" (no ${where}/${target}/index.ts or ${where}/${target}.ts): add it, then run \`supatype functions deploy ${target}\``)
}

/** Lines naming each job whose function is not an edge function. Empty when every one resolves. */
export function validateScheduleFunctions(config: ScheduleConfigInput, functionsDirs: readonly string[], cwd: string): string[] {
  const references = Object.entries(config.schedules ?? {}).map(([name, job]) => ({ subject: `schedules.${name}`, target: job.function }))
  return missingFunctionLines(references, functionsDirs, cwd)
}
