/**
 * The handler of the `handled` queue. It records what it was called with, fails the whole batch when
 * a message asks for that, and acks every message otherwise.
 */

interface Delivered {
  id: string
  outcome: unknown
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null
}

function delivered(body: unknown): Delivered[] {
  if (!isObject(body) || !Array.isArray(body["messages"])) return []
  return body["messages"].filter(isObject).map((entry) => {
    const message = entry["message"]
    return { id: String(entry["id"]), outcome: isObject(message) ? message["outcome"] : undefined }
  })
}

async function record(scheduledBy: string, body: unknown): Promise<void> {
  const url = Deno.env.get("SUPATYPE_URL") ?? ""
  const key = Deno.env.get("SUPATYPE_ANON_KEY") ?? ""
  const res = await fetch(`${url}/rest/v1/handler_call`, {
    method: "POST",
    headers: { apikey: key, Authorization: `Bearer ${key}`, "Content-Type": "application/json", Prefer: "return=minimal" },
    body: JSON.stringify({ id: crypto.randomUUID(), scheduledBy, request: JSON.stringify(body) }),
  })
  if (!res.ok) throw new Error(`recording the call failed: ${res.status} ${await res.text()}`)
}

export default async function queueWorker(req: Request): Promise<Response> {
  const body: unknown = await req.json().catch(() => null)
  await record(req.headers.get("x-supatype-schedule") ?? "", body)
  const messages = delivered(body)
  if (messages.some((m) => m.outcome === "fail")) return new Response("asked to fail", { status: 500 })
  return Response.json({ ack: messages.map((m) => m.id) })
}
