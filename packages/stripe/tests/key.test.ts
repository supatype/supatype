import { beforeEach, expect, it } from "vitest"
import { stripeKey, withKey } from "../src/shared/key.js"
import { context, KEY, start, type Fake } from "./fake.js"

let fake: Fake
beforeEach(() => {
  fake = start()
})

it("is the one connected in Studio, asked for once in each call of a handler", async () => {
  fake.connection = [200, { key: "rk_test_studio" }]
  const ctx = context()
  await stripeKey(ctx)
  expect(await stripeKey(ctx)).toEqual({ key: "rk_test_studio" })
  expect(fake.calls).toHaveLength(1)
  expect(fake.calls[0]).toMatchObject({ method: "POST", body: "{}" })
  expect(fake.calls[0]?.headers.get("authorization")).toBe("Bearer service-key")
  await stripeKey(context())
  expect(fake.calls).toHaveLength(2)
})

it.each([404, 410])("is the setting when the server answers %i, as nothing is connected", async (status) => {
  fake.connection = [status, {}]
  expect(await stripeKey(context())).toEqual({ key: KEY })
  expect(await stripeKey(context({ STRIPE_SECRET_KEY: "" }))).toEqual({ reason: "Stripe is not connected yet" })
})

it.each([401, 500])("is never the setting when the server answers %i, as it may be another account's", async (status) => {
  fake.connection = [status, {}]
  expect(await stripeKey(context())).toEqual({ reason: "The Stripe key could not be read" })
})

it("is the setting for a handler that cannot ask the server", async () => {
  const { serviceRoleKey: _, ...ctx } = context()
  expect(await stripeKey(ctx)).toEqual({ key: KEY })
  expect(fake.calls).toEqual([])
})

it("can be one that is not stored yet, without changing the handler's own", async () => {
  const ctx = context()
  expect(await stripeKey(withKey(ctx, "rk_test_new"))).toEqual({ key: "rk_test_new" })
  expect(await stripeKey(ctx)).toEqual({ key: KEY })
})
