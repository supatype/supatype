/**
 * `schedules` in `supatype.config.ts` and the route manifest's `schedules` key: timed jobs the server
 * runs by calling a function on a clock it keeps itself (a leader across replicas, no run history).
 * Only an `every` interval or a cron expression. The settings and their types are here, where the
 * manifest is written from them; the checks that need the project's files are in the CLI.
 */
import type { ManifestSchedule, ScheduleMap } from "@supatype/shared"

/**
 * A whole interval: "90s", "15m", "6h", "1d". The same text shape as the integrations' `Duration`,
 * declared here because `@supatype/types` exports another `Duration` (a field primitive) under that
 * name from its index, which hides the integrations' one.
 */
export type ScheduleInterval = `${number}${"s" | "m" | "h" | "d"}`

/** What a job's function may take, in milliseconds, when the entry sets none: the edge-function ceiling. */
export const DEFAULT_SCHEDULE_TIMEOUT_MS = 10_000

/** The shortest interval a job may run at, in seconds. The server's clock does not tick faster. */
export const MIN_SCHEDULE_EVERY_SECONDS = 60

/** The longest interval a job may run at, in seconds: 366 days, the server's overflow guard. */
export const MAX_SCHEDULE_EVERY_SECONDS = 366 * 24 * 60 * 60

interface ScheduleBase {
  /** The edge function (a directory under the functions folder) the server calls, as `/functions/v1/<name>`. */
  function: string
  /** Milliseconds the call may take. Default {@link DEFAULT_SCHEDULE_TIMEOUT_MS}. */
  timeout?: number
}

/** One job in the config: its function and either an interval or a cron expression. */
export type ScheduleConfigEntry = ScheduleBase & ({ every: ScheduleInterval; cron?: never } | { cron: string; every?: never })

/** `schedules` in the project config: job name to entry. */
export type SchedulesConfig = Record<string, ScheduleConfigEntry>

/** The slice of the project config the schedules are read from. */
export interface ScheduleConfigInput {
  schedules?: SchedulesConfig | undefined
}

const DURATION = /^(\d+)([smhd])$/
const UNIT_SECONDS: Readonly<Record<string, number>> = { s: 1, m: 60, h: 3600, d: 86400 }

/** "90s", "5m", "2h", "1d" as whole seconds, or undefined when `value` is not one of those. */
export function everySeconds(value: unknown): number | undefined {
  const match = typeof value === "string" ? DURATION.exec(value) : null
  if (match === null) return undefined
  return Number(match[1]) * (UNIT_SECONDS[match[2] ?? ""] ?? 0)
}

function manifestEntry(name: string, entry: ScheduleConfigEntry): ManifestSchedule {
  const timeout = entry.timeout ?? DEFAULT_SCHEDULE_TIMEOUT_MS
  if (entry.cron !== undefined) return { function: entry.function, timeout, cron: entry.cron.trim().split(/\s+/).join(" ") }
  const every = everySeconds(entry.every)
  // The config's own checks refuse this before the manifest is written; 0 would be a job that never waits.
  if (every === undefined) throw new Error(`schedules.${name}.every is not a duration such as "15m": ${JSON.stringify(entry.every)}`)
  return { function: entry.function, timeout, every }
}

/**
 * The manifest's `schedules` for `config`: each job with its timeout filled in, `every` in whole
 * seconds and a cron expression with single spaces. Empty when the config has none, so the key is
 * removed and a job taken out of the config stops. Read after the config's own checks have passed.
 */
export function manifestSchedules(config: ScheduleConfigInput): ScheduleMap {
  return Object.fromEntries(Object.entries(config.schedules ?? {}).map(([name, entry]) => [name, manifestEntry(name, entry)]))
}

/** The functions the config's jobs call, each once, sorted. */
export function scheduleFunctionNames(config: ScheduleConfigInput): string[] {
  const names = Object.values(config.schedules ?? {}).map((entry) => entry.function)
  return [...new Set(names)].sort()
}
