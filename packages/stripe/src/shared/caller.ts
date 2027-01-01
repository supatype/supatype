import type { FunctionContext } from "./context.js"
import { jsonOf, send } from "./net.js"
import { record, text, uuid } from "./values.js"

export interface Caller {
  id: string
  email: string | null
  /** For reads made as the caller, under their own access rules. */
  headers: Record<string, string>
}

/** Who is calling, as the auth server says. Nothing the request claims about itself is believed. */
export async function callerOf(req: Request, ctx: FunctionContext): Promise<Caller | null> {
  const authorization = req.headers.get("authorization")
  if (authorization === null) return null
  const headers = { authorization, apikey: ctx.anonKey }
  const res = await send(`${ctx.url}/auth/v1/user`, { headers })
  if (!res.ok) return null
  const user = record(await jsonOf(res))
  const id = uuid(user["id"])
  return id === null ? null : { id, email: text(user["email"]), headers }
}
