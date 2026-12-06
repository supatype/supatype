import { isJsonObject } from "./measure.js"

/** The milliseconds a stored duration, `{ ms }`, holds, or null for anything that is not one. */
export function durationMsOf(value: unknown): number | null {
  if (!isJsonObject(value)) return null
  const ms = value["ms"]
  return typeof ms === "number" && Number.isFinite(ms) && ms >= 0 ? ms : null
}
