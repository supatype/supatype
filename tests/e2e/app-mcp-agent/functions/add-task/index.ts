import { mcpTool, type AddTaskInput } from "../_supatype/mcp-tools.ts"

// Writes through the data API with the bearer the gateway minted for this call, so the person's
// access rules, the model's hook and its validator all apply, as they would for the person's app.
export default mcpTool<AddTaskInput>(async (input, caller, req) => {
  const base = Deno.env.get("SUPATYPE_URL") ?? "http://kong:8000"
  const res = await fetch(`${base}/rest/v1/task`, {
    method: "POST",
    headers: {
      authorization: req.headers.get("authorization") ?? "",
      apikey: Deno.env.get("SUPATYPE_ANON_KEY") ?? "",
      "content-type": "application/json",
      prefer: "return=representation",
    },
    body: JSON.stringify({ external_id: input.external_id, title: input.title, status: "open" }),
  })
  const body: unknown = await res.json().catch(() => null)
  if (!res.ok) throw new Error(`the API refused the task (${res.status}): ${JSON.stringify(body)}`)
  return { created: body, by: caller.id, tool: caller.tool }
})
