/** The currencies a price can be set in. Three-decimal ones are left out on purpose. */
export const CURRENCIES = [
  "gbp", "usd", "eur", "aud", "cad", "chf", "nzd", "sek", "nok", "dkk", "pln", "czk", "huf", "ron",
  "inr", "sgd", "hkd", "thb", "mxn", "brl", "zar", "aed", "jpy", "krw", "clp", "vnd",
] as const

/**
 * Stripe's currencies with no smaller unit (500 yen is 500) and with thousandths. Payments can arrive
 * in any of them, whatever a price here can be set in. ISK and UGX are not listed: Stripe still takes
 * them with two decimals.
 */
const ZERO_DECIMAL = new Set([
  "bif", "clp", "djf", "gnf", "jpy", "kmf", "krw", "mga", "pyg", "rwf", "vnd", "vuv", "xaf", "xof", "xpf",
])
const THREE_DECIMAL = new Set(["bhd", "jod", "kwd", "omr", "tnd"])

function decimalsOf(currency: string): number {
  if (ZERO_DECIMAL.has(currency)) return 0
  return THREE_DECIMAL.has(currency) ? 3 : 2
}

/**
 * "19.99" as "1999", worked out on the digits so that no float rounding can change a price.
 * Null when it is not an amount of that currency.
 */
export function toMinorUnits(amount: unknown, currency: string): string | null {
  const written = typeof amount === "number" ? String(amount) : typeof amount === "string" ? amount.trim() : ""
  const parts = /^(\d+)(?:\.(\d*))?$/.exec(written)
  if (parts === null) return null
  const [, whole = "", fraction = ""] = parts
  const places = decimalsOf(currency)
  if (/[1-9]/.test(fraction.slice(places))) return null
  return `${whole}${fraction.padEnd(places, "0").slice(0, places)}`.replace(/^0+(?=\d)/, "")
}

export function minorOrRefusal(amount: unknown, currency: string): { minor: string } | { reject: string } {
  const minor = toMinorUnits(amount, currency)
  return minor === null ? { reject: `That is not an amount of ${currency.toUpperCase()}` } : { minor }
}

/** Stripe's whole number as an amount: 1999 pence is "19.99". */
export function fromMinorUnits(minor: number, currency: string): string {
  const places = decimalsOf(currency)
  if (places === 0) return String(minor)
  const digits = String(minor).padStart(places + 1, "0")
  return `${digits.slice(0, -places)}.${digits.slice(-places)}`
}
