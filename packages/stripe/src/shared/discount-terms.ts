// What a discount row says, checked and compared.
import type { Row } from "./context.js"
import { text } from "./values.js"

export const isSet = (value: unknown): boolean => value !== null && value !== undefined && value !== ""

export function problem(row: Row): string | null {
  if (text(row["code"]) === null) return "A discount needs a code"
  if (isSet(row["percent_off"]) === isSet(row["amount_off"])) {
    return "Fill in either percent off or amount off, not both"
  }
  if (isSet(row["amount_off"]) && !isSet(row["currency"])) return "An amount off needs a currency"
  if (row["lasts"] === "months" && !isSet(row["months"])) return "Say how many months it lasts"
  if (isSet(row["ends_at"]) && Number.isNaN(Date.parse(String(row["ends_at"])))) return "That end date is not a date"
  return null
}

const asWritten = (value: unknown): string => String(value)

/** What Stripe cannot change on a code once it is made, and how two values of it are compared. */
const TERMS: Readonly<Record<string, (value: unknown) => string | number>> = {
  code: asWritten,
  percent_off: Number,
  amount_off: Number,
  currency: asWritten,
  lasts: asWritten,
  months: Number,
  product_id: asWritten,
  ends_at: (value) => Date.parse(String(value)),
  max_uses: Number,
}

/** By value: "10" and "10.00", or one instant written two ways, are not a change. */
export function changedTerms(old: Row, next: Row): boolean {
  return Object.entries(TERMS).some(([term, valueOf]) => {
    const before = isSet(old[term]) ? valueOf(old[term]) : null
    const after = isSet(next[term]) ? valueOf(next[term]) : null
    return before !== after
  })
}
