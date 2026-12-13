import { describe, expect, it } from "vitest"
import type { IntegrationMap } from "@supatype/types"
import {
  composeIntegrationEnv,
  integrationSecretNames,
  integrationServerVar,
  nativeIntegrationEnv,
  setSecretValues,
  unsetSecretWarnings,
} from "../src/integrations/secret-env.js"

/**
 * The server reads `SUPATYPE_INTEGRATION_<NAME>`, never `NAME`: a definition cannot point it at the
 * server's own secrets. These pin the names found in compiled definitions and the two places they are
 * handed on (the compose file and native dev), with no value ever written into the compose text.
 */
const shop: IntegrationMap[string] = {
  name: "shop",
  signIn: {
    verify: { alg: "HS256", secret: { env: ["SHOP_SECRET", "SHOP_SECRET_OLD"] } },
    issuer: "https://*.example.com",
    audience: { env: ["SHOP_CLIENT_ID"] },
    subject: ["sub"],
    leewaySeconds: 30,
    sessionLifetimeSeconds: 86400,
  },
  events: {
    signature: { style: "hmac-base64", header: "x-sig", secret: { env: ["SHOP_SECRET"] } },
    id: { header: "x-id" },
    topic: { header: "x-topic" },
    keepHeaders: [],
    maxBytes: 1024,
  },
}
const other: IntegrationMap[string] = {
  name: "other",
  connection: {
    obtain: "static",
    key: { env: ["OTHER_KEY"] },
    baseUrl: "https://api.example.com",
    apply: { header: "Authorization", format: "Bearer {key}" },
    response: { key: "k", expiresIn: "e", renewal: "r", renewalExpiresIn: "re", scopes: "s" },
  },
}
const map: IntegrationMap = { shop, other }

describe("integrationSecretNames", () => {
  it("finds every name in every block, once each, sorted", () => {
    expect(integrationSecretNames(map)).toEqual(["OTHER_KEY", "SHOP_CLIENT_ID", "SHOP_SECRET", "SHOP_SECRET_OLD"])
  })

  it("finds none in a definition with no secret", () => {
    expect(integrationSecretNames({ plain: { name: "plain" } })).toEqual([])
  })
})

describe("the server's variable", () => {
  it("carries the prefix, so a name cannot reach the server's own settings", () => {
    expect(integrationServerVar("SHOP_SECRET")).toBe("SUPATYPE_INTEGRATION_SHOP_SECRET")
  })
})

describe("composeIntegrationEnv", () => {
  it("names each variable and reads its value from .env, writing no value", () => {
    const text = composeIntegrationEnv(["SHOP_SECRET", "SHOP_CLIENT_ID"])
    expect(text).toContain('      SUPATYPE_INTEGRATION_SHOP_SECRET: "${SHOP_SECRET:-}"\n')
    expect(text).toContain('      SUPATYPE_INTEGRATION_SHOP_CLIENT_ID: "${SHOP_CLIENT_ID:-}"\n')
  })

  it("is empty when no definition names a secret", () => {
    expect(composeIntegrationEnv([])).toBe("")
  })
})

describe("setSecretValues", () => {
  it("takes each name that has a value and leaves out blank and missing ones", () => {
    expect(setSecretValues(["A", "B", "C"], { A: "one", B: "" })).toEqual({ A: "one" })
  })
})

describe("nativeIntegrationEnv", () => {
  it("sets the prefixed variable for a name with a value and leaves a blank or missing one unset", () => {
    const env = nativeIntegrationEnv(["A", "B", "C"], { A: "one", B: "", SUPATYPE_JWT_SECRET: "not-ours" })
    expect(env).toEqual({ SUPATYPE_INTEGRATION_A: "one" })
  })
})

describe("unsetSecretWarnings", () => {
  it("names the integration and the variable, never a value", () => {
    const warnings = unsetSecretWarnings(map, { SHOP_SECRET: "topsecret", SHOP_CLIENT_ID: "id", SHOP_SECRET_OLD: "old" })
    expect(warnings).toEqual(["OTHER_KEY is not set; integration other will refuse signed requests"])
    expect(JSON.stringify(warnings)).not.toContain("topsecret")
  })

  it("warns for each missing name of an integration", () => {
    expect(unsetSecretWarnings({ shop }, {})).toHaveLength(3)
  })
})
