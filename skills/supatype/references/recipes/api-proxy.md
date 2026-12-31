# Calling another company's API

A key that must stay secret is used from a function. Ask the person to set it, check the caller, and
pass on only the parameters you expect.

`supatype/functions/weather/index.ts`:

```ts
interface Context {
  env: Record<string, string | undefined>
}

export default async function weather(req: Request, ctx: Context): Promise<Response> {
  const key = ctx.env["WEATHER_API_KEY"]
  if (key === undefined) return Response.json({ message: "WEATHER_API_KEY is not set" }, { status: 500 })
  const input: unknown = await req.json()
  const city = typeof input === "object" && input !== null && "city" in input ? String(input.city).slice(0, 80) : ""
  const query = new URLSearchParams({ q: city, appid: key })
  const res = await fetch(`https://api.openweathermap.org/data/2.5/weather?${query.toString()}`)
  const body: unknown = await res.json()
  return Response.json(body, { status: res.status })
}
```

A function is a public address: anyone with the anon key can call it. Require a signed-in user (see
`llm-chat`) when each call costs money.
