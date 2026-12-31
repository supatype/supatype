import { describe, expect, it } from "vitest"
import { toCsv } from "../src/lib/sql-export.js"

/** A cell a spreadsheet would read as a formula is written as text, and a bare CR is quoted. */
describe("SQL result CSV export", () => {
  it("marks text that starts with a spreadsheet formula character", () => {
    for (const value of [
      '=HYPERLINK("https://example.test","open")',
      "+1+1",
      "-1+1",
      "@SUM(A1)",
      "\t=1+1",
      "\r=1+1",
    ]) {
      const [header, row] = toCsv(["note"], [{ note: value }]).split("\n")
      expect(header).toBe("note")
      expect(row ?? "").toContain(`'${value.slice(0, 1)}`)
    }
  })

  it("leaves numbers that start with a minus sign as numbers", () => {
    expect(toCsv(["amount"], [{ amount: -12 }, { amount: "+3" }])).toBe("amount\n-12\n'+3")
  })

  it("quotes fields containing a comma, a quote, a line feed or a carriage return", () => {
    expect(toCsv(["a", "b"], [{ a: 'x,"y"', b: "one\rtwo" }])).toBe('a,b\n"x,""y""","one\rtwo"')
  })

  it("keeps null and undefined cells empty", () => {
    expect(toCsv(["a", "b"], [{ a: null, b: undefined }])).toBe("a,b\n,")
  })

  it("marks a formula in the column heading too", () => {
    expect(toCsv(["=SUM(A1)"], [{ "=SUM(A1)": "x" }])).toBe("'=SUM(A1)\nx")
  })
})
