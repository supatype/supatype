/**
 * The settings of a connection whose key a person pastes into Studio (`obtain: "pasted"`): the hook
 * that checks the key, the hook that keeps the project's rows in step, and what Studio shows. The
 * project has one such key, so there is no tenant and nothing to exchange or renew.
 */
import type { ConnectionDisplay, ConnectionSpec } from "@supatype/types"
import { durationSeconds, fail, optionalString, readSettings, requireString, stringList, type Raw } from "./compile-values.js"

/** What only a pasted connection may set. */
export const PASTED_KEYS = ["setup", "catchUp", "display", "siteAddress"] as const
/** What a pasted connection may set at all. */
const ALLOWED = ["obtain", "baseUrl", "apply", ...PASTED_KEYS]
const DISPLAY_KEYS = ["title", "summary", "keyName", "keyUrl", "steps", "permissions", "listen"] as const
/** The server refuses a shorter wait: a catch-up reads a whole account. */
const MIN_CATCH_UP_SECONDS = 3600

/** A page Studio links to, so only ever https. */
function httpsUrl(value: string, at: string): string {
  return URL.canParse(value) && new URL(value).protocol === "https:" ? value : fail(at, "must be an https address")
}

function compilePermissions(value: unknown, at: string): NonNullable<ConnectionDisplay["permissions"]> {
  if (!Array.isArray(value)) fail(at, "must be a list of { name, level }")
  return value.map((item: unknown, index) => {
    const permission = readSettings(item, `${at}[${index}]`, ["name", "level"])
    return { name: requireString(permission, "name", `${at}[${index}]`), level: requireString(permission, "level", `${at}[${index}]`) }
  })
}

function compileDisplay(value: unknown, at: string): ConnectionDisplay {
  const display = readSettings(value, at, DISPLAY_KEYS)
  const summary = optionalString(display, "summary", at)
  const listen = optionalString(display, "listen", at)
  return {
    title: requireString(display, "title", at),
    ...(summary !== undefined && { summary }),
    keyName: requireString(display, "keyName", at),
    keyUrl: httpsUrl(requireString(display, "keyUrl", at), `${at}.keyUrl`),
    ...(display["steps"] !== undefined && { steps: stringList(display["steps"], `${at}.steps`) }),
    ...(display["permissions"] !== undefined && { permissions: compilePermissions(display["permissions"], `${at}.permissions`) }),
    ...(listen !== undefined && { listen }),
  }
}

function compileCatchUp(value: unknown, at: string): NonNullable<ConnectionSpec["catchUp"]> {
  const catchUp = readSettings(value, at, ["handler", "every"])
  const everySeconds = durationSeconds(catchUp["every"], `${at}.every`)
  if (everySeconds < MIN_CATCH_UP_SECONDS) fail(`${at}.every`, 'must be "1h" or longer')
  return { handler: requireString(catchUp, "handler", at), everySeconds }
}

/** Left out unless it is on, as the server reads an absent one as off. */
function compileSiteAddress(value: unknown, at: string): Pick<ConnectionSpec, "siteAddress"> {
  if (value !== undefined && typeof value !== "boolean") fail(at, "must be true or false")
  return value === true ? { siteAddress: true } : {}
}

/** The pasted settings of a connection, and a failure for one that is set on any other kind of connection. */
export function compilePasted(conn: Raw, at: string): Pick<ConnectionSpec, "setup" | "catchUp" | "display" | "siteAddress"> {
  if (conn["obtain"] !== "pasted") {
    const misplaced = PASTED_KEYS.find((key) => conn[key] !== undefined)
    return misplaced === undefined ? {} : fail(`${at}.${misplaced}`, 'is only for obtain: "pasted"')
  }
  const foreign = Object.keys(conn).find((key) => conn[key] !== undefined && !ALLOWED.includes(key))
  if (foreign !== undefined) fail(`${at}.${foreign}`, 'does not apply to obtain: "pasted", whose key a person gives')
  return {
    setup: requireString(conn, "setup", at),
    ...(conn["catchUp"] !== undefined && { catchUp: compileCatchUp(conn["catchUp"], `${at}.catchUp`) }),
    display: compileDisplay(conn["display"], `${at}.display`),
    ...compileSiteAddress(conn["siteAddress"], `${at}.siteAddress`),
  }
}
