// Going through many records, where one that cannot be done must not stop all the others.
import type { Row } from "./context.js"
import { each } from "./each.js"
import { SendAgain } from "./fetched.js"
import { RestError } from "./rest.js"

/** Refusals that are about the key or the moment, and so would meet every record. */
const ABOUT_ALL = new Set([401, 403, 429])

function isAboutThisOne(error: unknown): error is Error {
  if (!(error instanceof SendAgain || error instanceof RestError)) return false
  return error.status >= 400 && error.status < 500 && !ABOUT_ALL.has(error.status)
}

/** Does `work` for each row. One that is refused is logged and passed over. Any other failure stops them all. */
export function eachOrPassOver(what: string, rows: readonly Row[], work: (row: Row) => Promise<void>): Promise<void> {
  return each(rows, async (row) => {
    try {
      await work(row)
    } catch (error) {
      if (!isAboutThisOne(error)) throw error
      console.error(`${what} ${String(row["id"])} was passed over: ${error.message}`)
    }
  })
}
