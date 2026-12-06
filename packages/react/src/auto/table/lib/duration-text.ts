/**
 * A duration field is stored as JSON `{ ms }` and read as text such as `1h 30m`.
 *
 * Days are allowed, and a value shows days once it reaches 24 hours: 30 hours reads `1d 6h`.
 * Milliseconds show only when there are some. A value that is not `{ ms }` has no duration.
 */

import { isJsonObject } from "./json.js"

const SECOND = 1_000
const MINUTE = 60 * SECOND
const HOUR = 60 * MINUTE
const DAY = 24 * HOUR

/** Each unit the text is written in, largest first. */
const UNITS: readonly { symbol: string; ms: number }[] = [
  { symbol: "d", ms: DAY },
  { symbol: "h", ms: HOUR },
  { symbol: "m", ms: MINUTE },
  { symbol: "s", ms: SECOND },
  { symbol: "ms", ms: 1 },
]

/** Milliseconds as `1d 2h 3m 4s 5ms`, leaving out every unit that is zero; zero itself is `0s`. */
export function formatDuration(ms: number): string {
  let rest = Math.round(ms)
  const parts: string[] = []
  for (const unit of UNITS) {
    const count = Math.floor(rest / unit.ms)
    rest -= count * unit.ms
    if (count > 0) parts.push(`${count}${unit.symbol}`)
  }
  return parts.length > 0 ? parts.join(" ") : "0s"
}

/** The milliseconds a stored `{ ms }` holds, or null for anything that is not one. */
export function durationMsOf(value: unknown): number | null {
  if (!isJsonObject(value)) return null
  const ms = value["ms"]
  return typeof ms === "number" && Number.isFinite(ms) && ms >= 0 ? ms : null
}

/** A stored duration as text; null when the value is not one. */
export function formatDurationValue(value: unknown): string | null {
  const ms = durationMsOf(value)
  return ms === null ? null : formatDuration(ms)
}
