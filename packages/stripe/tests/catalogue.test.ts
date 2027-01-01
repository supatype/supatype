import { beforeEach, describe, expect, it } from "vitest"
import type { BeforeChangeContext, BeforeDeleteContext } from "../src/_supatype/hooks.ts"
import discounts from "../src/hooks/stripe-discount.js"
import prices from "../src/hooks/stripe-price.js"
import products from "../src/hooks/stripe-product.js"
import type { Row } from "../src/shared/context.js"
import { context, start, type Fake } from "./fake.js"

let fake: Fake
beforeEach(() => {
  fake = start()
  fake.tables["stripe_products"] = [{ id: "p1", stripe_id: "prod_9", name: "Plan" }]
  fake.records.set("promotion_codes/promo_old", { id: "promo_old", times_redeemed: 0 })
})

const removal = (old: Row[], env = {}): BeforeDeleteContext => ({
  ...context(env),
  operation: "delete",
  filter: "id=eq.x",
  previous: async () => ({ rows: old, truncated: false }),
})

/** A row that names its Stripe record already. */
const copyIn = (row: Row, env = {}): BeforeChangeContext => ({ ...context(env), operation: "insert", rows: [row] })

const insert = ({ stripe_id: _, ...row }: Row, env = {}): BeforeChangeContext => copyIn(row, env)

const update = (old: Row[], patch: Row, env = {}): BeforeChangeContext => ({
  ...context(env),
  operation: "update",
  patch,
  filter: "id=eq.x",
  previous: async () => ({ rows: old, truncated: false }),
})

const PRICE: Row = {
  id: "r1",
  product_id: "p1",
  amount: 9,
  currency: "gbp",
  every: "month",
  active: true,
  stripe_id: "price_old",
}
const CODE: Row = { id: "d1", code: "HALF", percent_off: "50", lasts: "once", active: true, stripe_id: "promo_old" }

describe.each([
  ["product", products, { name: "Plan" }],
  ["price", prices, PRICE],
  ["discount", discounts, CODE],
])("the %s hook without a key", (_name, hook, row) => {
  it("refuses the save and sends nothing anywhere", async () => {
    const env = { STRIPE_SECRET_KEY: undefined }
    const refused = { reject: "Stripe is not connected yet" }
    expect(await hook.beforeChange(insert(row, env))).toEqual(refused)
    expect(await hook.beforeChange(update([row], { active: false }, env))).toEqual(refused)
    expect(fake.asked).toEqual([])
  })
})

describe("products", () => {
  it("are made in Stripe before they are saved, with an idempotency key", async () => {
    const verdict = await products.beforeChange(insert({ id: "p2", name: "Book" }))
    expect(verdict).toEqual({ rows: [{ id: "p2", name: "Book", stripe_id: "prod_1" }] })
    expect(fake.sent("products")).toEqual({ name: "Book", active: "true", "metadata[supatype_id]": "p2" })
    expect(fake.asked[0]?.headers.get("idempotency-key")).toMatch(/^product-p2-/)
  })

  it("copied in from Stripe are saved as they are, and one duplicated in Studio gets its own record", async () => {
    const copied = { id: "p2", name: "Old", stripe_id: "prod_old" }
    expect(await products.beforeChange(copyIn(copied))).toEqual({ rows: [copied] })
    expect(fake.stripeCalls()).toEqual([])
    const verdict = await products.beforeChange(copyIn({ id: "p3", name: "Plan", stripe_id: "prod_9" }))
    expect(verdict).toEqual({ rows: [{ id: "p3", name: "Plan", stripe_id: "prod_1" }] })
  })

  it("are not saved when Stripe refuses them", async () => {
    fake.fail("/v1/products", 400, "Name is too long")
    expect(await products.beforeChange(insert({ name: "x" }))).toEqual({ reject: "Stripe said: Name is too long" })
  })

  it("send only the changes Stripe keeps a copy of", async () => {
    const old = [{ id: "p1", stripe_id: "prod_9" }]
    expect(await products.beforeChange(update(old, { description: null }))).toEqual({})
    expect(fake.sent("products/prod_9")).toEqual({ description: "" })
  })

  it("send nothing when the caller may change no row", async () => {
    const verdict = await products.beforeChange(update([], { name: "Renamed by a stranger" }))
    expect(verdict).toEqual({ reject: "That product could not be read, so nothing was changed" })
    expect(fake.asked).toEqual([])
  })

  it("are archived before they are deleted", async () => {
    expect(await products.beforeDelete(removal([{ id: "p9", stripe_id: "prod_9" }]))).toEqual({})
    expect(fake.sent("products/prod_9")).toEqual({ active: "false" })
  })

  it.each(["stripe_prices", "stripe_discounts"])("are not deleted while %s still point at them", async (table) => {
    fake.tables[table] = [{ id: "x", product_id: "p9" }]
    const verdict = await products.beforeDelete(removal([{ id: "p9", stripe_id: "prod_9" }]))
    expect(verdict).toMatchObject({ reject: expect.stringContaining("first") as unknown })
    expect(fake.stripeCalls()).toEqual([])
  })
})

describe("prices", () => {
  it("are made in the currency's smallest unit", async () => {
    await prices.beforeChange(insert({ ...PRICE, amount: "19.99", stripe_id: undefined }))
    expect(fake.sent("prices")).toMatchObject({ product: "prod_9", unit_amount: "1999", "recurring[interval]": "month" })
    await prices.beforeChange(insert({ ...PRICE, amount: "500", currency: "jpy", every: "once" }))
    expect(fake.sent("prices")).toMatchObject({ unit_amount: "500", currency: "jpy" })
    expect(fake.sent("prices")).not.toHaveProperty("recurring[interval]")
  })

  it("become a new Stripe price when the terms change, and the old one stays on until the save", async () => {
    const verdict = await prices.beforeChange(update([PRICE], { amount: "12.50" }))
    expect(verdict).toEqual({ patch: { amount: "12.50", stripe_id: "price_1" } })
    expect(fake.stripeCalls()).toEqual(["POST prices"])
  })

  it("make a new price again when going back to an old amount", async () => {
    await prices.beforeChange(update([PRICE], { amount: "12.50" }))
    const back = await prices.beforeChange(update([{ ...PRICE, amount: "12.50", stripe_id: "price_1" }], { amount: 9 }))
    expect(back).toEqual({ patch: { amount: 9, stripe_id: "price_2" } })
  })

  it("are saved when Stripe never had the old one, as after connecting another account", async () => {
    const swapped = { ...PRICE, stripe_id: "price_new" }
    fake.fail("/v1/prices/price_old", 404)
    await expect(prices.afterChange({ ...context(), operation: "update", rows: [swapped], old: [PRICE] })).resolves.toBeUndefined()
    fake.fail("/v1/prices/price_old", 500)
    await expect(prices.afterChange({ ...context(), operation: "update", rows: [swapped], old: [PRICE] })).rejects.toThrow()
  })

  it("cope with an after-hook that is told neither rows nor old rows", async () => {
    await expect(prices.afterChange({ ...context(), operation: "update" })).resolves.toBeUndefined()
    expect(fake.asked).toEqual([])
  })

  it("retire the old price only after the new one is saved", async () => {
    const rows = [{ ...PRICE, stripe_id: "price_new" }]
    await prices.afterChange({ ...context(), operation: "update", old: [PRICE], rows })
    expect(fake.stripeCalls()).toEqual(["POST prices/price_old"])
    expect(fake.sent("prices/price_old")).toEqual({ active: "false" })
  })

  it("only switch Stripe's price when just that changed", async () => {
    expect(await prices.beforeChange(update([PRICE], { active: false }))).toEqual({})
    expect(fake.stripeCalls()).toEqual(["POST prices/price_old"])
  })

  it("are not saved when Stripe refuses them", async () => {
    fake.fail("/v1/prices")
    const verdict = await prices.beforeChange(update([PRICE], { amount: "0.01" }))
    expect(verdict).toEqual({ reject: "Stripe said: amount too small" })
  })

  it("are changed one at a time, and archived before they are deleted", async () => {
    const two = await prices.beforeChange(update([PRICE, PRICE], { amount: "1" }))
    expect(two).toEqual({ reject: "Change one price at a time" })
    expect(fake.asked).toEqual([])
    expect(await prices.beforeDelete(removal([PRICE]))).toEqual({})
    expect(fake.sent("prices/price_old")).toEqual({ active: "false" })
  })
})

describe.each([
  ["product", products, { id: "p9", stripe_id: "prod_9" }, "products/prod_9"],
  ["price", prices, PRICE, "prices/price_old"],
  ["discount", discounts, CODE, "promotion_codes/promo_old"],
])("deleting a %s", (_name, hook, row, path) => {
  it("is refused when Stripe will not switch it off", async () => {
    fake.fail(`POST /v1/${path}`, 500, "try later")
    expect(await hook.beforeDelete(removal([row]))).toEqual({ reject: "Stripe said: try later" })
  })

  it("goes ahead when Stripe no longer has it", async () => {
    fake.fail(`POST /v1/${path}`, 404, "No such object")
    expect(await hook.beforeDelete(removal([row]))).toEqual({})
  })

  it("sends nothing for a caller who may delete nothing", async () => {
    expect(await hook.beforeDelete(removal([]))).toMatchObject({ reject: expect.stringContaining("could not be read") as unknown })
    expect(fake.asked).toEqual([])
  })

  it("is refused without a key", async () => {
    const verdict = await hook.beforeDelete(removal([row], { STRIPE_SECRET_KEY: undefined }))
    expect(verdict).toEqual({ reject: "Stripe is not connected yet" })
    expect(fake.stripeCalls()).toEqual([])
  })

  it("has one mechanism only", () => {
    expect(hook).not.toHaveProperty("afterDelete")
  })
})

describe("discount codes", () => {
  it("are made switched off, and switched on once the row is saved", async () => {
    const row = { ...CODE, id: "d2", stripe_id: undefined, product_id: "p1" }
    const verdict = await discounts.beforeChange(insert(row))
    expect(verdict).toMatchObject({ rows: [{ id: "d2", stripe_id: "promo_2" }] })
    expect(fake.sent("promotion_codes")).toMatchObject({ code: "HALF", active: "false" })
    expect(fake.sent("coupons")).toMatchObject({ percent_off: "50", "applies_to[products][0]": "prod_9" })
    const keys = fake.asked.filter((call) => call.method === "POST").map((call) => call.headers.get("idempotency-key"))
    expect(keys).toEqual([expect.stringMatching(/^coupon-d2-new-/), expect.stringMatching(/^code-d2-new-/)])
    const saved = { ...row, stripe_id: "promo_2" }
    fake.tables["stripe_discounts"] = [saved]
    await discounts.afterChange({ ...context(), operation: "insert", rows: [saved] })
    expect(fake.sent("promotion_codes/promo_2")).toEqual({ active: "true" })
  })

  it("refuse a code that is already live in Stripe", async () => {
    fake.records.set("promotion_codes", { data: [{ id: "promo_7" }] })
    expect(await discounts.beforeChange(insert(CODE))).toEqual({ reject: "Stripe said: that code is already in use" })
    expect(fake.stripeCalls()).toEqual(["GET promotion_codes"])
  })

  it("are refused rather than applied to everything when their product is not in Stripe", async () => {
    const verdict = await discounts.beforeChange(insert({ ...CODE, product_id: "missing" }))
    expect(verdict).toEqual({ reject: "That product is not in Stripe yet" })
    expect(fake.stripeCalls()).not.toContain("POST coupons")
  })

  it.each([
    [{ amount_off: "5" }, "Fill in either percent off or amount off, not both"],
    [{ percent_off: null, amount_off: "5" }, "An amount off needs a currency"],
    [{ lasts: "months" }, "Say how many months it lasts"],
  ])("are refused when they make no sense: %o", async (change, reason) => {
    expect(await discounts.beforeChange(update([CODE], change))).toEqual({ reject: reason })
    expect(fake.asked).toEqual([])
  })
})

describe("changing a discount code's terms", () => {
  it("makes the new code switched off, and only then switches the old one off", async () => {
    const verdict = await discounts.beforeChange(update([CODE], { percent_off: "25" }))
    expect(verdict).toEqual({ patch: { percent_off: "25", stripe_id: "promo_2" } })
    expect(fake.stripeCalls()).toEqual([
      "GET promotion_codes/promo_old",
      "POST coupons",
      "POST promotion_codes",
      "POST promotion_codes/promo_old",
    ])
    expect(fake.sent("promotion_codes")).toMatchObject({ active: "false" })
    expect(fake.sent("promotion_codes/promo_old")).toEqual({ active: "false" })
  })

  it("leaves the old code alone when Stripe refuses the new one", async () => {
    fake.fail("POST /v1/coupons", 400, "Invalid percent")
    const verdict = await discounts.beforeChange(update([CODE], { percent_off: "150" }))
    expect(verdict).toEqual({ reject: "Stripe said: Invalid percent" })
    expect(fake.stripeCalls()).not.toContain("POST promotion_codes/promo_old")
  })

  it("is refused when the new name is taken, before anything is switched off", async () => {
    fake.records.set("promotion_codes", { data: [{ id: "promo_7" }] })
    const verdict = await discounts.beforeChange(update([CODE], { code: "OTHER" }))
    expect(verdict).toEqual({ reject: "Stripe said: that code is already in use" })
    expect(fake.asked.filter((call) => call.method === "POST")).toEqual([])
  })

  it.each([
    [{ percent_off: "50.00" }],
    [{ max_uses: "5" }],
    [{ ends_at: "2030-01-01T01:00:00+01:00" }],
  ])("is not a change when %o is the same value written differently", async (patch) => {
    const old = { ...CODE, max_uses: 5, ends_at: "2030-01-01T00:00:00Z" }
    expect(await discounts.beforeChange(update([old], patch))).toEqual({})
    expect(fake.asked).toEqual([])
  })

  const used = (times: number, before?: string): void => {
    const metadata = before === undefined ? {} : { used_before: before }
    fake.records.set("promotion_codes/promo_old", { id: "promo_old", times_redeemed: times, metadata })
  }

  it("keeps only the uses that are left, counting earlier versions of the code", async () => {
    used(3, "4")
    await discounts.beforeChange(update([{ ...CODE, max_uses: 10 }], { percent_off: "25" }))
    expect(fake.sent("promotion_codes")).toMatchObject({ max_redemptions: "3", "metadata[used_before]": "7" })
  })

  it("counts uses of a code with no limit, for when one is set", async () => {
    used(3)
    await discounts.beforeChange(update([CODE], { percent_off: "25" }))
    expect(fake.sent("promotion_codes")).toMatchObject({ "metadata[used_before]": "3" })
    expect(fake.sent("promotion_codes")).not.toHaveProperty("max_redemptions")
  })

  it("is refused when no use is left and the limit was not raised", async () => {
    used(5)
    const verdict = await discounts.beforeChange(update([{ ...CODE, max_uses: 5 }], { percent_off: "25" }))
    expect(verdict).toEqual({ reject: "This code has been used 5 times. Set its limit above 5 to change it" })
    expect(fake.asked.filter((call) => call.method === "POST")).toEqual([])
    await discounts.beforeChange(update([{ ...CODE, max_uses: 5 }], { max_uses: 8 }))
    expect(fake.sent("promotion_codes")).toMatchObject({ max_redemptions: "3" })
  })
})

describe("switching a discount code on", () => {
  const OFF: Row = { ...CODE, active: false }

  it("waits until the row is saved", async () => {
    expect(await discounts.beforeChange(update([OFF], { active: true }))).toEqual({})
    expect(fake.asked.filter((call) => call.method === "POST")).toEqual([])
    fake.tables["stripe_discounts"] = [CODE]
    await discounts.afterChange({ ...context(), operation: "update", old: [OFF], rows: [CODE] })
    expect(fake.sent("promotion_codes/promo_old")).toEqual({ active: "true" })
  })

  it("is refused when the name has been taken since", async () => {
    fake.records.set("promotion_codes", { data: [{ id: "promo_7" }] })
    const verdict = await discounts.beforeChange(update([OFF], { active: true }))
    expect(verdict).toEqual({ reject: "Stripe said: that code is already in use" })
  })

  it("does not wait to switch one off", async () => {
    expect(await discounts.beforeChange(update([CODE], { active: false }))).toEqual({})
    expect(fake.sent("promotion_codes/promo_old")).toEqual({ active: "false" })
  })

  it("switches the replaced code off before the new one on", async () => {
    const next = { ...CODE, stripe_id: "promo_new" }
    fake.tables["stripe_discounts"] = [next]
    await discounts.afterChange({ ...context(), operation: "update", old: [CODE], rows: [next] })
    expect(fake.stripeCalls()).toEqual(["POST promotion_codes/promo_old", "POST promotion_codes/promo_new"])
    expect(fake.sent("promotion_codes/promo_new")).toEqual({ active: "true" })
  })

  it("applies what the row says now, not what the late message said", async () => {
    fake.tables["stripe_discounts"] = [OFF]
    await discounts.afterChange({ ...context(), operation: "insert", rows: [CODE] })
    expect(fake.sent("promotion_codes/promo_old")).toEqual({ active: "false" })
  })

  it.each([
    ["deleted", []],
    ["given another Stripe code", [{ ...CODE, stripe_id: "promo_later" }]],
  ])("does nothing when the row has since been %s", async (_name, held) => {
    fake.tables["stripe_discounts"] = held
    await discounts.afterChange({ ...context(), operation: "insert", rows: [CODE] })
    expect(fake.stripeCalls()).toEqual([])
  })

  it("works when the after-hook is told no old rows", async () => {
    fake.tables["stripe_discounts"] = [CODE]
    await discounts.afterChange({ ...context(), operation: "update", rows: [CODE] })
    expect(fake.sent("promotion_codes/promo_old")).toEqual({ active: "true" })
  })

  it("leaves Stripe alone after an edit that changes nothing it holds", async () => {
    await discounts.afterChange({ ...context(), operation: "update", old: [CODE], rows: [CODE] })
    expect(fake.asked).toEqual([])
  })
})
