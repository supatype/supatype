# Push notifications (Expo)

Store each phone's Expo push token against its user, and send from a function to the Expo push
service. Getting the token needs `expo-notifications` and a real device build, not the web preview.

`supatype/schema/index.ts`:

```ts
import type { CreatedBy, Model, Owner, Unique, UUID } from "@supatype/types"

export type PushToken = Model<{
  id: UUID
  token: Unique<string>
  created_by: CreatedBy<{ onDelete: "cascade" }>
}, {
  access: { read: Owner<"created_by">; create: Owner<"created_by">; update: Owner<"created_by">; delete: Owner<"created_by"> }
}>
```

`supatype/functions/notify-me/index.ts` (sends to the caller's own phones):

```ts
interface Context {
  url: string
  anonKey: string
}

export default async function notifyMe(req: Request, ctx: Context): Promise<Response> {
  const authorization = req.headers.get("Authorization")
  if (authorization === null) return Response.json({ message: "Sign in first" }, { status: 401 })
  const res = await fetch(`${ctx.url}/rest/v1/push_token?select=token`, {
    headers: { Authorization: authorization, apikey: ctx.anonKey },
  })
  if (!res.ok) return Response.json({ message: "Could not read your devices" }, { status: res.status })
  const rows: unknown = await res.json()
  const messages = (Array.isArray(rows) ? rows : []).map((row: unknown) => ({
    to: typeof row === "object" && row !== null && "token" in row ? String(row.token) : "",
    title: "Your reminder",
  }))
  const sent = await fetch("https://exp.host/--/api/v2/push/send", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(messages),
  })
  return Response.json({ ok: sent.ok }, { status: sent.ok ? 200 : 502 })
}
```

Sending to other people's phones means reading rows the caller may not read, which needs the
service role. An app builder does not grant it.
