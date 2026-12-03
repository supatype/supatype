// A small function in the shape functions-worker loads: default export (req, ctx) => Response.
export default async function hello(req: Request, ctx: { functionName: string; env: Record<string, string> }): Promise<Response> {
  const body = req.method === "POST" ? await req.text() : ""
  return Response.json({ fn: ctx.functionName, method: req.method, echo: body, greeting: ctx.env.GREETING ?? null })
}
