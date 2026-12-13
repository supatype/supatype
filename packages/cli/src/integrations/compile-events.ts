import { isOneOf } from "@supatype/shared"
import type { EventsSpec } from "@supatype/types"
import {
  asObject,
  durationSeconds,
  fail,
  locator,
  onlyKeys,
  optionalString,
  readSettings,
  requireString,
  secretRef,
  stringList,
  type Raw,
} from "./compile-values.js"

const EVENTS_KEYS = ["signature", "id", "topic", "tenant", "keepHeaders", "maxBytes", "handlers"] as const
const SIGNATURE_STYLES = ["hmac-base64", "hmac-hex", "timestamp-hmac-hex"] as const
const isSignatureStyle = isOneOf(SIGNATURE_STYLES)
const DEFAULT_MAX_BYTES = 5 * 1024 * 1024
const MAX_BYTES_CEILING = 20 * 1024 * 1024

function compileSignature(value: unknown, at: string): EventsSpec["signature"] {
  const sig = asObject(value, at)
  const style = sig["style"]
  if (!isSignatureStyle(style)) {
    fail(`${at}.style`, `must be one of ${SIGNATURE_STYLES.join(", ")}, not ${JSON.stringify(style)}`)
  }
  onlyKeys(sig, ["style", "header", "prefix", "secret", "tolerance"], at)
  const prefix = optionalString(sig, "prefix", at)
  return {
    style,
    header: requireString(sig, "header", at),
    ...(prefix !== undefined && { prefix }),
    secret: secretRef(sig["secret"], `${at}.secret`),
    ...(sig["tolerance"] !== undefined && { toleranceSeconds: durationSeconds(sig["tolerance"], `${at}.tolerance`) }),
  }
}

function compileTenant(value: unknown, at: string): NonNullable<EventsSpec["tenant"]> {
  const obj = readSettings(value, at, ["header", "body", "unsigned"])
  const { unsigned, ...place } = obj
  if (unsigned !== undefined && unsigned !== true) fail(`${at}.unsigned`, "can only be true")
  const where = locator(place, at)
  return unsigned === true ? { ...where, unsigned: true } : where
}

function compileMaxBytes(value: unknown, at: string): number {
  if (value === undefined) return DEFAULT_MAX_BYTES
  if (typeof value !== "number" || !Number.isInteger(value) || value < 1 || value > MAX_BYTES_CEILING) {
    fail(at, `must be a whole number of bytes from 1 to ${MAX_BYTES_CEILING} (20 MiB)`)
  }
  return value
}

function compileHandlers(value: unknown, at: string): Record<string, string> {
  const handlers = asObject(value, at)
  return Object.fromEntries(Object.keys(handlers).map((topic) => [topic, requireString(handlers, topic, at)]))
}

function optionalParts(events: Raw, at: string): Pick<EventsSpec, "tenant" | "handlers"> {
  return {
    ...(events["tenant"] !== undefined && { tenant: compileTenant(events["tenant"], `${at}.tenant`) }),
    ...(events["handlers"] !== undefined && { handlers: compileHandlers(events["handlers"], `${at}.handlers`) }),
  }
}

/** `events`: the signature, where id, topic and tenant sit, and the defaults for the rest. */
export function compileEvents(value: unknown, at: string): EventsSpec {
  const events = readSettings(value, at, EVENTS_KEYS)
  return {
    signature: compileSignature(events["signature"], `${at}.signature`),
    id: locator(events["id"], `${at}.id`),
    topic: locator(events["topic"], `${at}.topic`),
    ...optionalParts(events, at),
    keepHeaders: events["keepHeaders"] === undefined ? [] : stringList(events["keepHeaders"], `${at}.keepHeaders`),
    maxBytes: compileMaxBytes(events["maxBytes"], `${at}.maxBytes`),
  }
}
