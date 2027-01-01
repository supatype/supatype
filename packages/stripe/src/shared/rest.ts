import type { FunctionContext, Row } from "./context.js"
import { jsonOf, send } from "./net.js"
import { isRecord, list } from "./values.js"

export function serviceHeaders(ctx: FunctionContext): Record<string, string> {
  const key = ctx.serviceRoleKey
  if (key === undefined) throw new Error("This handler has not been given the service role")
  return { apikey: key, authorization: `Bearer ${key}`, "content-type": "application/json" }
}

export class RestError extends Error {
  constructor(readonly status: number) {
    super(`The database API answered ${status}`)
  }
}

async function rowsOf(res: Response): Promise<Row[]> {
  if (!res.ok) throw new RestError(res.status)
  return list(await jsonOf(res)).filter(isRecord)
}

export async function restRead(ctx: FunctionContext, path: string): Promise<Row[]> {
  return rowsOf(await send(`${ctx.url}/rest/v1/${path}`, { headers: serviceHeaders(ctx) }))
}

interface Write {
  method: "POST" | "PATCH"
  body: Row
  /** What to do with a row that is already there. */
  duplicates?: "ignore-duplicates"
}

/** Returns the rows the write changed or added. */
export async function restWrite(ctx: FunctionContext, path: string, write: Write): Promise<Row[]> {
  const duplicates = write.duplicates === undefined ? "" : `,resolution=${write.duplicates}`
  const res = await send(`${ctx.url}/rest/v1/${path}`, {
    method: write.method,
    headers: { ...serviceHeaders(ctx), prefer: `return=representation${duplicates}` },
    body: JSON.stringify(write.body),
  })
  return rowsOf(res)
}
