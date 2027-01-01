import { readFileSync } from "node:fs"
import { describe, expect, it } from "vitest"
import { CURRENCIES, fromMinorUnits, toMinorUnits } from "../src/shared/money.js"

describe("amounts", () => {
  it.each([
    ["19.99", "gbp", "1999"],
    [19.99, "gbp", "1999"],
    ["1.15", "usd", "115"],
    [4.1, "eur", "410"],
    ["9", "gbp", "900"],
    ["0.05", "gbp", "5"],
    ["0.00", "gbp", "0"],
    ["9.500", "gbp", "950"],
    ["500", "jpy", "500"],
    ["500.00", "jpy", "500"],
    ["999999999999.99", "gbp", "99999999999999"],
  ])("turns %s %s into %s exactly", (amount, currency, minor) => {
    expect(toMinorUnits(amount, currency)).toBe(minor)
  })

  it.each([
    ["9.999", "gbp"],
    ["500.5", "jpy"],
    ["-1", "gbp"],
    ["1e3", "gbp"],
    ["", "gbp"],
    [null, "gbp"],
  ])("refuses %s %s", (amount, currency) => {
    expect(toMinorUnits(amount, currency)).toBeNull()
  })

  it("turns Stripe's whole numbers back", () => {
    const back = [fromMinorUnits(1999, "gbp"), fromMinorUnits(5, "usd"), fromMinorUnits(0, "eur")]
    expect(back).toEqual(["19.99", "0.05", "0.00"])
    expect(fromMinorUnits(500, "jpy")).toBe("500")
  })

  it.each(["bif", "clp", "djf", "gnf", "jpy", "kmf", "krw", "mga", "pyg", "rwf", "vnd", "vuv", "xaf", "xof", "xpf"])(
    "reads %s as having no smaller unit",
    (currency) => {
      expect(fromMinorUnits(500, currency)).toBe("500")
    },
  )

  it.each(["bhd", "jod", "kwd", "omr", "tnd"])("reads %s as having thousandths", (currency) => {
    expect([fromMinorUnits(1500, currency), fromMinorUnits(5, currency)]).toEqual(["1.500", "0.005"])
  })

  it("offers in Studio exactly the currencies the code knows, without three-decimal ones", () => {
    const schema = readFileSync(new URL("../schema/index.ts", import.meta.url), "utf8")
    const union = /type StripeCurrency =([\s\S]*?)\r?\n\r?\n/.exec(schema)?.[1] ?? ""
    expect([...union.matchAll(/"([a-z]{3})"/g)].map((found) => found[1])).toEqual([...CURRENCIES])
    for (const three of ["bhd", "jod", "kwd", "omr", "tnd"]) expect(CURRENCIES).not.toContain(three)
  })
})
