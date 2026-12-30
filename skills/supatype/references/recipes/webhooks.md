# Telling another service

Save the record, then call a function that sends the message. The address is a secret, so ask the
person to set `NOTIFY_WEBHOOK_URL`.

`supatype/functions/notify/index.ts`:

```ts
interface Context {
  env: Record<string, string | undefined>
}

export default async function notify(req: Request, ctx: Context): Promise<Response> {
  const url = ctx.env["NOTIFY_WEBHOOK_URL"]
  if (url === undefined) return Response.json({ message: "NOTIFY_WEBHOOK_URL is not set" }, { status: 500 })
  const input: unknown = await req.json()
  const title = typeof input === "object" && input !== null && "title" in input ? String(input.title).slice(0, 200) : ""
  if (title === "") return Response.json({ message: "Nothing to send" }, { status: 400 })
  const res = await fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ text: `New: ${title}` }),
  })
  return res.ok ? Response.json({ sent: true }) : Response.json({ message: "Could not send" }, { status: 502 })
}
```

This sends only when the app calls it: it is not signed or retried, and a write made another way says
nothing. A function is a public address, so require a signed-in user (see `llm-chat`). Do not put the
address in app code. Say so if the person needs every change delivered: that takes a schema webhook
and `supatype push` from a terminal.
