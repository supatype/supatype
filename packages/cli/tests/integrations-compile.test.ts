import { describe, expect, it } from "vitest"
import type { IntegrationDefinition } from "@supatype/types"
import { compileIntegrations, IntegrationCompileError } from "../src/integrations/compile.js"
import { defineIntegration, env } from "../src/config.js"

/**
 * A definition compiles to the manifest's `integrations` entry: durations in whole seconds, secrets
 * as variable names, defaults filled. What the server could not use fails here, naming the setting.
 */
const full = (): IntegrationDefinition =>
  defineIntegration({
    name: "partner",
    tenantPattern: "^[a-z0-9-]+\\.example\\.com$",
    signIn: {
      verify: { alg: "HS256", secret: [env("PARTNER_SECRET"), env("PARTNER_SECRET_OLD")] },
      issuer: "https://*.example.com/admin",
      audience: env("PARTNER_CLIENT_ID"),
      tenant: "dest|host",
      subject: ["sub", "iss"],
      claims: { "app_metadata.account": "dest|host" },
      leeway: "1m",
    },
    events: {
      signature: { style: "hmac-base64", header: "X-Signature", secret: env("PARTNER_SECRET") },
      id: { header: "X-Event-Id" },
      topic: { header: "X-Topic" },
      tenant: { header: "X-Account", unsigned: true },
      keepHeaders: ["X-Api-Version"],
      handlers: { "orders/paid": "markPaid" },
    },
    connection: {
      obtain: "token-exchange",
      keyUrl: "https://{tenant}/admin/oauth/access_token",
      exchange: { form: { client_id: env("PARTNER_CLIENT_ID"), subject_token: "{subjectToken}", account: "{tenant}" } },
      renew: { form: { grant_type: "refresh_token" }, before: "5m", keepAlive: "30d", finalStatus: [400] },
      baseUrl: "https://{tenant}/admin/api/2026-10",
      budget: { style: "headers", remaining: "X-Calls-Left" },
    },
    erasure: { "customers/erase": { eraseSubject: "customer.id" }, "account/erase": { eraseTenant: true }, "app/disconnected": { removeConnection: true } },
  })

const compileOne = (def: unknown) => compileIntegrations([def])

/** The failure message of compiling `def`, so a test pins what the author is told. */
function refusal(def: unknown): string {
  try {
    compileOne(def)
  } catch (error) {
    if (error instanceof IntegrationCompileError) return error.message
    throw error
  }
  return ""
}

/** `full()` with one block's setting replaced (or dropped when `undefined`). */
function withSetting(block: "signIn" | "events" | "connection", key: string, value: unknown): unknown {
  const def: Record<string, unknown> = { ...full() }
  const next: Record<string, unknown> = Object.assign({}, def[block], { [key]: value })
  if (value === undefined) delete next[key]
  return { ...def, [block]: next }
}

describe("compileIntegrations", () => {
  it("compiles every block: seconds, secret names, defaults", () => {
    const spec = compileIntegrations([full()])["partner"]
    expect(spec?.tenantPattern).toBe("^[a-z0-9-]+\\.example\\.com$")
    expect(spec?.signIn).toEqual({
      verify: { alg: "HS256", secret: { env: ["PARTNER_SECRET", "PARTNER_SECRET_OLD"] } },
      issuer: "https://*.example.com/admin",
      audience: { env: ["PARTNER_CLIENT_ID"] },
      tenant: "dest|host",
      subject: ["sub", "iss"],
      claims: { "app_metadata.account": "dest|host" },
      leewaySeconds: 60,
      sessionLifetimeSeconds: 86400,
    })
    expect(spec?.events).toEqual({
      signature: { style: "hmac-base64", header: "X-Signature", secret: { env: ["PARTNER_SECRET"] } },
      id: { header: "X-Event-Id" },
      topic: { header: "X-Topic" },
      tenant: { header: "X-Account", unsigned: true },
      keepHeaders: ["X-Api-Version"],
      maxBytes: 5 * 1024 * 1024,
      handlers: { "orders/paid": "markPaid" },
    })
    expect(spec?.erasure).toEqual({
      "customers/erase": { eraseSubject: "customer.id" },
      "account/erase": { eraseTenant: true },
      "app/disconnected": { removeConnection: true },
    })
  })

  it("compiles the connection with the response and apply defaults, and secrets inside forms", () => {
    const connection = compileIntegrations([full()])["partner"]?.connection
    expect(connection?.exchange).toEqual({ form: { client_id: { env: ["PARTNER_CLIENT_ID"] }, subject_token: "{subjectToken}", account: "{tenant}" } })
    expect(connection?.renew).toEqual({ form: { grant_type: "refresh_token" }, beforeSeconds: 300, keepAliveSeconds: 2592000, finalStatus: [400] })
    expect(connection?.response).toEqual({ key: "access_token", expiresIn: "expires_in", renewal: "refresh_token", renewalExpiresIn: "refresh_token_expires_in", scopes: "scope" })
    expect(connection?.apply).toEqual({ header: "Authorization", format: "Bearer {key}" })
    expect(connection?.budget).toEqual({ style: "headers", remaining: "X-Calls-Left" })
  })

  it("compiles fixedClaims as literal app metadata beside token claims", () => {
    const fixedClaims = { "app_metadata.role": "member", "app_metadata.plan": "pro" }
    const signIn = compileOne(withSetting("signIn", "fixedClaims", fixedClaims))["partner"]?.signIn
    expect(signIn?.fixedClaims).toEqual(fixedClaims)
    expect(signIn?.claims).toEqual({ "app_metadata.account": "dest|host" })
  })

  it("compiles a session lookup, filling the method", () => {
    const session = { request: { path: "/v1/account.json" }, claims: { "app_metadata.account_id": "account.id" } }
    const spec = compileOne(withSetting("connection", "session", session))["partner"]?.connection?.session
    expect(spec).toEqual({ request: { method: "GET", path: "/v1/account.json" }, claims: { "app_metadata.account_id": "account.id" } })
    const post = { request: { method: "POST", path: "/q/{tenant}", body: { ask: "id" } }, claims: { "app_metadata.a": "x" } }
    const compiled = compileOne(withSetting("connection", "session", post))["partner"]?.connection?.session
    expect(compiled?.request).toEqual({ method: "POST", path: "/q/{tenant}", body: { ask: "id" } })
  })

  it("keeps the path filters host, lower and tail on a session claim", () => {
    const claims = { "app_metadata.a": "data.node.id|tail", "app_metadata.b": "url|host", "app_metadata.c": "name|lower" }
    const session = { request: { method: "POST", path: "/graphql", body: { query: "{ node { id } }" } }, claims }
    const spec = compileOne(withSetting("connection", "session", session))["partner"]?.connection?.session
    expect(spec?.claims).toEqual(claims)
  })

  it("accepts a definition with one block, and one with none", () => {
    expect(compileOne({ name: "bare" })["bare"]).toEqual({ name: "bare" })
    const single = compileOne({ name: "inbox", events: { signature: { style: "hmac-hex", header: "X-S", prefix: "sha256=", secret: "env(INBOX_SECRET)" }, id: { body: "id" }, topic: { body: "type" } } })
    expect(single["inbox"]?.events?.signature).toEqual({ style: "hmac-hex", header: "X-S", prefix: "sha256=", secret: { env: ["INBOX_SECRET"] } })
  })

  it("compiles a static connection with its stored key as a reference", () => {
    const spec = compileOne({ name: "fixed", connection: { obtain: "static", key: "env(FIXED_KEY)", baseUrl: "https://api.example.com" } })["fixed"]
    expect(spec?.connection?.key).toEqual({ env: ["FIXED_KEY"] })
  })

  it("keeps a literal audience as a literal", () => {
    expect(compileOne(withSetting("signIn", "audience", "my-app"))["partner"]?.signIn?.audience).toBe("my-app")
  })

  it("converts a tolerance and a session lifetime to seconds", () => {
    const events = withSetting("events", "signature", { style: "timestamp-hmac-hex", header: "X-S", secret: "env(S)", tolerance: "5m" })
    expect(compileOne(events)["partner"]?.events?.signature).toMatchObject({ style: "timestamp-hmac-hex", toleranceSeconds: 300 })
    const sign = withSetting("signIn", "sessionLifetime", "2h")
    expect(compileOne(sign)["partner"]?.signIn?.sessionLifetimeSeconds).toBe(7200)
  })

  it("refuses two definitions with one name", () => {
    expect(() => compileIntegrations([full(), full()])).toThrow('integration "partner": is defined twice')
  })
})

describe("what a definition may not hold", () => {
  it("refuses a literal where a secret is required, naming the setting", () => {
    const events = withSetting("events", "signature", { style: "hmac-base64", header: "X-S", secret: "hunter2" })
    expect(refusal(events)).toBe('integration "partner".events.signature.secret: must be env("NAME") so the secret stays out of the project, not a literal')
    expect(refusal(withSetting("signIn", "verify", { alg: "HS256", secret: "hunter2" }))).toContain("signIn.verify.secret: must be env")
    expect(refusal({ name: "fixed", connection: { obtain: "static", key: "literal", baseUrl: "https://x" } })).toContain("connection.key: must be env")
  })

  it("refuses a secret name the server could not read", () => {
    expect(refusal(withSetting("events", "signature", { style: "hmac-hex", header: "X", secret: "env(lower_case)" }))).toContain("names lower_case, which must be capitals")
  })

  it("refuses a {tenant} template when no tenantPattern is declared", () => {
    const def = { ...full(), tenantPattern: undefined }
    expect(refusal(def)).toContain("tenantPattern: is required because a URL template uses {tenant}")
  })

  it("accepts a definition whose templates do not use {tenant} and has no pattern", () => {
    expect(refusal({ name: "plain", connection: { obtain: "static", key: "env(PLAIN_KEY)", baseUrl: "https://api.example.com" } })).toBe("")
  })

  it("refuses a claim outside app_metadata., naming it", () => {
    expect(refusal(withSetting("signIn", "claims", { role: "x" }))).toContain('signIn.claims.role: a claim must be named "app_metadata.<name>"')
    expect(refusal(withSetting("signIn", "claims", { "app_metadata.": "x" }))).toContain("signIn.claims.app_metadata.")
  })

  it("refuses a fixed claim outside app_metadata., without a name, or with an empty or non-string value", () => {
    const fixed = (value: unknown): string => refusal(withSetting("signIn", "fixedClaims", value))
    expect(fixed({ role: "member" })).toContain('signIn.fixedClaims.role: a fixed claim must be named "app_metadata.<name>"')
    expect(fixed({ "app_metadata.": "member" })).toContain("signIn.fixedClaims.app_metadata.")
    expect(fixed({ "app_metadata.role": "" })).toContain("signIn.fixedClaims.app_metadata.role: is required and must be a non-empty string")
    expect(fixed({ "app_metadata.role": 1 })).toContain("signIn.fixedClaims.app_metadata.role: is required and must be a non-empty string")
    expect(fixed("member")).toContain("signIn.fixedClaims: must be an object")
    expect(fixed([])).toContain("signIn.fixedClaims: must be an object")
  })

  it("refuses a session claim outside app_metadata., an unknown placeholder and a bad method", () => {
    const set = (session: unknown): string => refusal(withSetting("connection", "session", session))
    expect(set({ request: { path: "/a" }, claims: { role: "x" } })).toContain('connection.session.claims.role: a claim must be named "app_metadata.<name>"')
    expect(set({ request: { path: "/{nope}" }, claims: { "app_metadata.a": "x" } })).toContain("connection.session.request.path: {nope} is not a placeholder")
    expect(set({ request: { method: "PUT", path: "/a" }, claims: { "app_metadata.a": "x" } })).toContain("connection.session.request.method: must be")
    expect(set({ request: { path: "/a" }, claims: { "app_metadata.a": "x" }, extra: 1 })).toContain('"extra" is not a setting here')
  })

  it("refuses an unknown placeholder, naming it", () => {
    const connection = withSetting("connection", "baseUrl", "https://{account}/api")
    expect(refusal(connection)).toContain("connection.baseUrl: {account} is not a placeholder")
    expect(refusal(withSetting("connection", "keyUrl", "https://{tenant}/{nope}"))).toContain("{nope} is not a placeholder")
  })

  it("accepts {renewalKey} next to {key} in a renew form, and still refuses a near miss", () => {
    const renew = { form: { refresh_token: "{renewalKey}", old: "{key}" }, before: "5m" }
    const spec = compileOne(withSetting("connection", "renew", renew))["partner"]
    expect(spec?.connection?.renew?.form).toEqual({ refresh_token: "{renewalKey}", old: "{key}" })
    const bad = withSetting("connection", "renew", { form: { refresh_token: "{renewalkey}" }, before: "5m" })
    expect(refusal(bad)).toContain("{renewalkey} is not a placeholder")
  })

  it("refuses a setting it cannot read, naming the key, never skipping it", () => {
    expect(refusal({ ...full(), webhooks: {} })).toContain('"webhooks" is not a setting here')
    expect(refusal(withSetting("events", "retries", 3))).toContain('events: "retries" is not a setting here')
    expect(refusal(withSetting("connection", "scope", "read"))).toContain('connection: "scope" is not a setting here')
    expect(refusal(withSetting("signIn", "verify", { alg: "HS256", secret: "env(S)", kid: "1" }))).toContain('"kid" is not a setting here')
  })

  it("refuses a bad name, a bad duration and a bad style", () => {
    expect(refusal({ name: "Has Space" })).toContain('name "Has Space" must be lower case')
    expect(refusal(withSetting("signIn", "leeway", "30"))).toContain('signIn.leeway: must be a duration such as "30s"')
    expect(refusal(withSetting("signIn", "leeway", "0s"))).toContain("signIn.leeway")
    expect(refusal(withSetting("events", "signature", { style: "md5", header: "X", secret: "env(S)" }))).toContain("events.signature.style: must be one of")
    expect(refusal(withSetting("connection", "obtain", "magic"))).toContain("connection.obtain: must be one of")
  })

  it("refuses a pattern the server's engine cannot run, and one that is not a pattern", () => {
    expect(refusal({ ...full(), tenantPattern: "(?=a)b" })).toContain("look-around or a back-reference")
    expect(refusal({ ...full(), tenantPattern: "([" })).toContain("is not a valid pattern")
  })

  it("refuses a maxBytes over 20 MiB", () => {
    expect(refusal(withSetting("events", "maxBytes", 21 * 1024 * 1024))).toContain("events.maxBytes: must be a whole number of bytes from 1 to 20971520")
  })

  it("refuses a key on a connection that gets its key from the platform, and a static one with none", () => {
    expect(refusal(withSetting("connection", "key", "env(K)"))).toContain('connection.key: is only for obtain: "static"')
    expect(refusal({ name: "fixed", connection: { obtain: "static", baseUrl: "https://x" } })).toContain("connection.key: must be env")
  })

  it("refuses an erasure rule that is not exactly one operation", () => {
    expect(refusal({ ...full(), erasure: { t: { eraseTenant: true, removeConnection: true } } })).toContain("erasure.t: must be exactly one of")
    expect(refusal({ ...full(), erasure: { t: { eraseTenant: false } } })).toContain("eraseTenant must be true")
    expect(refusal({ ...full(), erasure: { t: { delete: true } } })).toContain('"delete" is not a setting here')
  })

  it("compiles the tenant body path, requires, forbids and the subject fallback of an erasure rule (decision 38)", () => {
    const erasure = {
      "customers/erase": { eraseSubject: "customer.id", eraseSubjectFallback: "customer.email", tenant: { body: "shop_domain" }, requires: ["customer"] },
      "account/erase": { eraseTenant: true, tenant: { body: "shop_domain" }, forbids: ["customer"] },
      "app/disconnected": { removeConnection: true, tenant: { body: "domain|lower" }, forbids: ["customer", "shop_domain"] },
    }
    expect(compileOne({ ...full(), erasure })[`partner`]?.erasure).toEqual(erasure)
  })

  it("refuses a malformed tenant body, a bad requires or forbids, and a fallback on a rule that is not eraseSubject", () => {
    const rule = (over: Record<string, unknown>): unknown => ({ ...full(), erasure: { t: { eraseTenant: true, ...over } } })
    expect(refusal(rule({ tenant: "account" }))).toContain("erasure.t.tenant: must be an object")
    expect(refusal(rule({ tenant: { header: "X-Account" } }))).toContain('erasure.t.tenant: must be { body: "<path>" }')
    expect(refusal(rule({ tenant: { body: "account..domain" } }))).toContain("erasure.t.tenant.body: \"account..domain\" is not a path")
    expect(refusal(rule({ tenant: { body: "" } }))).toContain("erasure.t.tenant.body")
    expect(refusal(rule({ requires: "customer" }))).toContain("erasure.t.requires: must be a list of non-empty strings")
    expect(refusal(rule({ forbids: ["a b"] }))).toContain("erasure.t.forbids[0]: \"a b\" is not a path")
    expect(refusal(rule({ eraseSubjectFallback: "customer.email" }))).toContain("erasure.t.eraseSubjectFallback: is only for an eraseSubject rule")
    expect(refusal({ ...full(), erasure: { t: { eraseSubject: "customer.id", eraseSubjectFallback: 3 } } })).toContain("erasure.t.eraseSubjectFallback")
  })

  it("refuses a locator that names both a header and a body path, or neither", () => {
    expect(refusal(withSetting("events", "id", { header: "A", body: "b" }))).toContain("events.id: must name where the value sits")
    expect(refusal(withSetting("events", "topic", {}))).toContain("events.topic: must name where the value sits")
  })
})

describe("the package's authoring helpers", () => {
  it("exports defineIntegration and env beside defineConfig, as identity and reference helpers", async () => {
    const api = await import("../src/index.js")
    const definition = { name: "partner" }
    expect(api.defineIntegration(definition)).toBe(definition)
    expect(api.env("PARTNER_SECRET")).toBe("env(PARTNER_SECRET)")
    expect(typeof api.defineConfig).toBe("function")
  })
})
