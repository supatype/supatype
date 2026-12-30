# Live updates, chat and presence

Changes to a table arrive over the built-in socket, filtered by the model's `read` rule. Never
poll, and never open your own socket.

`src/LiveMessages.tsx`:

```tsx
import { useQuery, useSubscription } from "@supatype/react"

export function LiveMessages({ room }: { room: string }) {
  const { data, error, refetch } = useQuery("message", { filter: { room }, order: { column: "created_at" } })
  useSubscription(`messages:${room}`, { table: "message", filter: `room=eq.${room}`, callback: () => refetch() })
  if (error !== null) return <p role="alert">{error.message}</p>
  return <ul>{data?.map((message) => <li key={message.id}>{message.body}</li>)}</ul>
}
```

For typing indicators and who is online, use broadcast and presence. Declare the channel, or anyone
with the anon key can join it.

`supatype/schema/index.ts`:

```ts
import type { Channel, LoggedIn } from "@supatype/types"

export type RoomChannel = Channel<"room:{name}", {
  params: { name: string }
  access: { join: LoggedIn; send: LoggedIn; track: LoggedIn }
}>
```
