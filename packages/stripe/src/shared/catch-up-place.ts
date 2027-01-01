// Where a run of the nightly check has got to. The server keeps it as text between two calls.
import { record, text } from "./values.js"

/** The first run copies everything Stripe has. Test purchases go first, as they must stop counting at once. */
const COPY_ALL = [
  "tests", "products", "prices", "codes", "matchProducts", "matchPrices", "matchCodes",
  "customers", "subscriptions", "sessions", "invoices", "leftovers", "endpoint",
] as const
/** Every later one goes through what happened since the last. */
const CATCH_UP = ["events", "matchProducts", "matchPrices", "matchCodes", "endpoint"] as const

export type StepName = (typeof COPY_ALL)[number] | (typeof CATCH_UP)[number]

/** Times are Stripe's, in whole seconds. */
export interface Place {
  all: boolean
  step: StepName
  /** The last record of the page before, or null at the start of a step. */
  after: string | null
  started: number
  since: number
}

const HOUR = 3600
/** Stripe keeps events for 30 days. */
const EVENTS_KEPT = 29 * 24 * HOUR
/** A run is tried again at its next turn, a day later. By then it has missed what happened meanwhile. */
const STALE = 12 * HOUR

const stepsOf = (all: boolean): readonly StepName[] => (all ? COPY_ALL : CATCH_UP)

function begin(since: number | null, now: number): Place {
  const all = since === null || now - since > EVENTS_KEPT
  return { all, step: all ? "tests" : "events", after: null, started: now, since: since ?? now }
}

/** An hour is gone over twice, for events that Stripe was slow to list. */
const sinceOf = (started: number): number => started - HOUR

function parsed(cursor: string): Record<string, unknown> {
  try {
    return record(JSON.parse(cursor))
  } catch {
    return {}
  }
}

/**
 * A run that could not finish begins again after half a day, so that one thing it cannot do, such as an
 * endpoint someone deleted, does not stop the rest for good. Copying a big account goes on where it was.
 */
export function placeOf(cursor: string, now: number): Place {
  const saved = parsed(cursor)
  const { since, started } = saved
  if (typeof since !== "number") return begin(null, now)
  const all = saved["all"] === true
  const step = stepsOf(all).find((name) => name === saved["step"])
  if (step === undefined || typeof started !== "number") return begin(since, now)
  if (now - started > STALE && !(all && step !== "endpoint")) return begin(all ? sinceOf(started) : since, now)
  return { all, step, after: text(saved["after"]), started, since }
}

/** The place to go on from, once a step has answered where its next page starts. */
export function nextPlace(place: Place, after: string | null): { cursor: string; done: boolean } {
  if (after !== null) return { cursor: JSON.stringify({ ...place, after }), done: false }
  const steps = stepsOf(place.all)
  const step = steps[steps.indexOf(place.step) + 1]
  if (step === undefined) return { cursor: JSON.stringify({ since: sinceOf(place.started) }), done: true }
  return { cursor: JSON.stringify({ ...place, step, after: null }), done: false }
}
