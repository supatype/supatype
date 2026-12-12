import type { BudgetDecl, ConnectionSpec, SessionSpec } from "@supatype/types"
import { compileClaims } from "./compile-signin.js"
import {
  asObject,
  checkTemplate,
  durationSeconds,
  fail,
  formValues,
  onlyKeys,
  optionalString,
  requireString,
  secretRef,
  type Raw,
  type TemplateUse,
} from "./compile-values.js"

const CONNECTION_KEYS = ["obtain", "keyUrl", "exchange", "renew", "swap", "response", "key", "baseUrl", "apply", "budget", "session"] as const
const OBTAIN_STYLES = ["token-exchange", "oauth-code", "static"] as const
const DEFAULT_RESPONSE = {
  key: "access_token",
  expiresIn: "expires_in",
  renewal: "refresh_token",
  renewalExpiresIn: "refresh_token_expires_in",
  scopes: "scope",
} as const
const DEFAULT_APPLY = { header: "Authorization", format: "Bearer {key}" } as const

function compileObtain(value: unknown, at: string): ConnectionSpec["obtain"] {
  const found = OBTAIN_STYLES.find((style) => style === value)
  return found ?? fail(at, `must be one of ${OBTAIN_STYLES.join(", ")}, not ${JSON.stringify(value)}`)
}

function compileForm(value: unknown, at: string, use: TemplateUse): { form: ReturnType<typeof formValues> } {
  const block = asObject(value, at)
  onlyKeys(block, ["form"], at)
  return { form: formValues(block["form"], `${at}.form`, use) }
}

function compileRenew(value: unknown, at: string, use: TemplateUse): NonNullable<ConnectionSpec["renew"]> {
  const renew = asObject(value, at)
  onlyKeys(renew, ["form", "before", "keepAlive", "finalStatus"], at)
  return {
    form: formValues(renew["form"], `${at}.form`, use),
    beforeSeconds: durationSeconds(renew["before"], `${at}.before`),
    ...(renew["keepAlive"] !== undefined && { keepAliveSeconds: durationSeconds(renew["keepAlive"], `${at}.keepAlive`) }),
    finalStatus: finalStatus(renew["finalStatus"], `${at}.finalStatus`),
  }
}

function finalStatus(value: unknown, at: string): number[] {
  if (value === undefined) return []
  const isStatus = (code: unknown): code is number => typeof code === "number" && Number.isInteger(code) && code >= 100 && code <= 599
  if (!Array.isArray(value) || !value.every(isStatus)) fail(at, "must be a list of HTTP status codes")
  return value.filter(isStatus)
}

function compileResponse(value: unknown, at: string): ConnectionSpec["response"] {
  const given = value === undefined ? {} : asObject(value, at)
  onlyKeys(given, Object.keys(DEFAULT_RESPONSE), at)
  const read = (key: keyof typeof DEFAULT_RESPONSE): string => optionalString(given, key, at) ?? DEFAULT_RESPONSE[key]
  return {
    key: read("key"),
    expiresIn: read("expiresIn"),
    renewal: read("renewal"),
    renewalExpiresIn: read("renewalExpiresIn"),
    scopes: read("scopes"),
  }
}

function compileApply(value: unknown, at: string, use: TemplateUse): ConnectionSpec["apply"] {
  if (value === undefined) return { ...DEFAULT_APPLY }
  const apply = asObject(value, at)
  onlyKeys(apply, ["header", "format"], at)
  const format = optionalString(apply, "format", at) ?? DEFAULT_APPLY.format
  return { header: requireString(apply, "header", at), format: checkTemplate(format, `${at}.format`, use) }
}

function compileBudget(value: unknown, at: string): BudgetDecl {
  const budget = asObject(value, at)
  switch (budget["style"]) {
    case "body":
      onlyKeys(budget, ["style", "path"], at)
      return { style: "body", path: requireString(budget, "path", at) }
    case "headers": {
      onlyKeys(budget, ["style", "remaining", "reset"], at)
      const reset = optionalString(budget, "reset", at)
      return { style: "headers", remaining: requireString(budget, "remaining", at), ...(reset !== undefined && { reset }) }
    }
    case "back-off":
      onlyKeys(budget, ["style"], at)
      return { style: "back-off" }
    default:
      return fail(`${at}.style`, `must be "body", "headers" or "back-off", not ${JSON.stringify(budget["style"])}`)
  }
}

/** `session`: a lookup after sign-in whose answer fills app metadata. Only app metadata can be set. */
function compileSession(value: unknown, at: string, use: TemplateUse): SessionSpec {
  const session = asObject(value, at)
  onlyKeys(session, ["request", "claims"], at)
  const request = asObject(session["request"], `${at}.request`)
  onlyKeys(request, ["method", "path", "body"], `${at}.request`)
  return {
    request: {
      method: sessionMethod(request["method"], `${at}.request.method`),
      path: checkTemplate(requireString(request, "path", `${at}.request`), `${at}.request.path`, use),
      ...(request["body"] !== undefined && { body: request["body"] }),
    },
    claims: compileClaims(session["claims"], `${at}.claims`),
  }
}

function sessionMethod(value: unknown, at: string): "GET" | "POST" {
  if (value === undefined) return "GET"
  return value === "GET" || value === "POST" ? value : fail(at, `must be "GET" or "POST", not ${JSON.stringify(value)}`)
}

/** A key is stored for `static` only; every other style gets one from the platform. */
function compileKey(conn: Raw, obtain: ConnectionSpec["obtain"], at: string): Pick<ConnectionSpec, "key"> {
  if (obtain === "static") return { key: secretRef(conn["key"], `${at}.key`) }
  if (conn["key"] !== undefined) fail(`${at}.key`, 'is only for obtain: "static"; this connection gets its key from the platform')
  return {}
}

function compileFlows(conn: Raw, at: string, use: TemplateUse): Pick<ConnectionSpec, "exchange" | "renew" | "swap"> {
  return {
    ...(conn["exchange"] !== undefined && { exchange: compileForm(conn["exchange"], `${at}.exchange`, use) }),
    ...(conn["renew"] !== undefined && { renew: compileRenew(conn["renew"], `${at}.renew`, use) }),
    ...(conn["swap"] !== undefined && { swap: compileForm(conn["swap"], `${at}.swap`, use) }),
  }
}

/** `connection`: how a key is obtained and kept, with the response and apply defaults filled. */
export function compileConnection(value: unknown, at: string, use: TemplateUse): ConnectionSpec {
  const conn = asObject(value, at)
  onlyKeys(conn, CONNECTION_KEYS, at)
  const obtain = compileObtain(conn["obtain"], `${at}.obtain`)
  const keyUrl = optionalString(conn, "keyUrl", at)
  return {
    obtain,
    ...(keyUrl !== undefined && { keyUrl: checkTemplate(keyUrl, `${at}.keyUrl`, use) }),
    ...compileFlows(conn, at, use),
    response: compileResponse(conn["response"], `${at}.response`),
    ...compileKey(conn, obtain, at),
    baseUrl: checkTemplate(requireString(conn, "baseUrl", at), `${at}.baseUrl`, use),
    apply: compileApply(conn["apply"], `${at}.apply`, use),
    ...(conn["budget"] !== undefined && { budget: compileBudget(conn["budget"], `${at}.budget`) }),
    ...(conn["session"] !== undefined && { session: compileSession(conn["session"], `${at}.session`, use) }),
  }
}
