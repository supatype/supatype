/** Characters a spreadsheet reads a text cell as a formula when they lead it. */
const FORMULA_LEAD = /^[=+\-@\t\r]/

/** One CSV field: numbers stay numbers, text that could be a formula is prefixed with a quote mark. */
function csvField(value: unknown): string {
  if (value === null || value === undefined) return ""
  if (typeof value === "number" || typeof value === "bigint") return String(value)
  const text = String(value)
  const safe = FORMULA_LEAD.test(text) ? `'${text}` : text
  return /[",\r\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe
}

/** Query results as CSV text, with every cell safe to open in a spreadsheet. */
export function toCsv(columns: string[], rows: Record<string, unknown>[]): string {
  const lines = [
    columns.map(csvField).join(","),
    ...rows.map((row) => columns.map((column) => csvField(row[column])).join(",")),
  ]
  return lines.join("\n")
}
