# AI chat

The model's key lives in a function secret. Ask the person to set `ANTHROPIC_API_KEY`; never put it
in the app. The function checks who is calling, then streams the provider's answer through.

In a hosted app builder the file is `supatype/functions/chat/index.ts`; in a CLI project,
`functions/chat/index.ts`.

`supatype/functions/chat/index.ts`:

```ts
interface Context {
  url: string
  anonKey: string
  env: Record<string, string | undefined>
}

async function signedIn(req: Request, ctx: Context): Promise<boolean> {
  const authorization = req.headers.get("Authorization")
  if (authorization === null) return false
  const res = await fetch(`${ctx.url}/auth/v1/user`, { headers: { Authorization: authorization, apikey: ctx.anonKey } })
  return res.ok
}

export default async function chat(req: Request, ctx: Context): Promise<Response> {
  if (!(await signedIn(req, ctx))) return Response.json({ message: "Sign in first" }, { status: 401 })
  const key = ctx.env["ANTHROPIC_API_KEY"]
  if (key === undefined) return Response.json({ message: "ANTHROPIC_API_KEY is not set" }, { status: 500 })
  const input: unknown = await req.json()
  const prompt = typeof input === "object" && input !== null && "prompt" in input ? String(input.prompt) : ""
  const answer = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: { "x-api-key": key, "anthropic-version": "2023-06-01", "content-type": "application/json" },
    body: JSON.stringify({ model: "claude-haiku-5-5", max_tokens: 1024, stream: true, messages: [{ role: "user", content: prompt }] }),
  })
  return new Response(answer.body, { status: answer.status, headers: { "content-type": "text/event-stream" } })
}
```

`functions.invoke` waits for the whole answer, so read a stream with `fetch`.

`src/ask.ts`:

```ts
import { supatype } from "./supatype"

export async function ask(prompt: string, onChunk: (text: string) => void): Promise<void> {
  const { data } = await supatype.auth.getSession()
  const res = await fetch(`${supatype.url}/functions/v1/chat`, {
    method: "POST",
    headers: { apikey: supatype.anonKey, Authorization: `Bearer ${data.session?.accessToken ?? ""}` },
    body: JSON.stringify({ prompt }),
  })
  if (!res.ok || res.body === null) throw new Error(`The assistant answered ${res.status}`)
  const reader = res.body.pipeThrough(new TextDecoderStream()).getReader()
  for (let part = await reader.read(); !part.done; part = await reader.read()) onChunk(part.value)
}
```

The chunks are the provider's server-sent events: parse the `content_block_delta` lines for the text.
A signed-in caller spends the person's credit, so limit prompt length before going live.
