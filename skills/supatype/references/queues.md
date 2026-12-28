# Queues

A queue is a list of jobs waiting to be done, in the project's own Postgres: send an email, resize an upload, call another service. A message is sent, one consumer receives it and it is hidden from the others for a while, and the consumer marks it done, asks for a retry or gives up on it. Beta: APIs and config may change between releases.

Full page: https://supatype.com/docs/queues

Needs a `supatype/postgres` image that carries pg_topics 0.2.1 or later. On an existing database, move to that image and restart: pg_topics updates itself. On Cloud, a project must be on the new Postgres image before it can push a queue.

A queued message is as durable as any other row in your database: `queues.send` waits for it to be written to the primary's disk, and on projects with a standby it has the same short asynchronous failover window as your tables.

## Queue or topic

| You want | Use |
| --- | --- |
| Work done once, by whoever is free, possibly later, retried on failure, dead-lettered after N tries | **Queue** |
| A record of what happened, in order per key, read by several independent readers, replayable | **Topic** ([topics.md](topics.md)) |
| Both: record the order was placed, and send the receipt | A topic for the event, a queue for the job. The handler of one may send to the other. |

## What queues do not do

Read this before choosing a queue for a job.

- No exactly once. Delivery is at least once. **Write every handler so it is safe to run twice on the same message.**
- No order is promised, and there is no priority.
- One message can be at most 1 MB. One handler call receives at most 4 MB of messages.
- A delay cannot be longer than the queue's `retention`.
- If the functions service cannot be reached, Supatype stops taking messages until it can, so an outage costs a message at most about one try. A queue with `attempts: 1` can therefore move a message to its dead letters during an outage. You can send it again with Requeue in Studio's Dead letters view, or with `queues.requeue` and the service role key.
- `send` returns `{ error }` only: there is no message id.
- A push that changes `partitions` is refused while the queue holds messages (waiting, received, delayed or dead-lettered).
- `retention` does three things: how long the queue's log is kept, how long an unfinished message can hold that back, and the age at which dead letters are deleted. A message nobody finishes is dead-lettered, never dropped.
- A retried or released message has still used that attempt. On the last one it is dead-lettered.
- The doubled `backoff` wait stops at one day (a `backoff` longer than a day is used as it is).
- Each partition has at most 2,000 unfinished messages handed out or waiting for a retry. A full one hands out nothing new until some finish.
- A handler takes one batch at a time per queue.
- No cancelling a delayed message from the client, no fan-out or routing keys, no cron in the queue, no hosted long-running worker.

## Declare a queue

```ts
import type { Any, Private, Queue, Role, UUID } from "@supatype/types"

export type SendWelcome = Queue<"send-welcome", {
  message: {
    userId: UUID
    locale: "en" | "de"
  }
  visibility: "30 seconds"   // optional, default "30 seconds"
  attempts: 5                // optional, default 5
  backoff: "10 seconds"      // optional, default "10 seconds", doubled per attempt
  retention: "7 days"        // optional, default "7 days"
  partitions: 4              // optional, 1 to 1024, default 4
  access: {
    send: Any<[Private, Role<"api">]>
    receive: Role<"worker">
  }
  handler: {                 // optional: the declared consumer
    function: "send-welcome" // an edge function in functions/
    batch: 10                // optional, 1 to 100, default 10
    timeout: 30000           // optional, ms per batch, default 30000
  }
}>
```

- `visibility`, `backoff` and `retention` are a whole number (at least 1; `backoff` may be 0) and a unit: `second`, `minute`, `hour`, `day` or `week`, singular or plural. No months or years.
- A message field can be `string`, `number`, `boolean`, `UUID`, `Timestamp`, a union of string literals, an optional field, a nested object, or an array of these.
- `access` takes `send` and `receive`, with `Public`, `Private`, `LoggedIn`, `Role<...>`, `Any`, `All` and `Not`. No row rules. An operation left out is denied to everyone but the service role.
- `supatype push` creates it in a `queues` schema, served by the API as functions only.
- Removing the declaration drops the queue, its messages and its dead letters after a warning. `visibility`, `attempts`, `backoff` and `retention` change in place (push warns when `retention` gets shorter).
- SQL and HTTP use the snake case name (`send_welcome`); the client uses camel case (`sendWelcome`).

## Send

```ts
const { error } = await client.queues.sendWelcome.send({ userId, locale: "en" })
await client.queues.sendWelcome.send({ userId, locale: "en" }, { delay: "10 minutes" })
```

`send` does not throw. A bad shape is refused and writes nothing. A refused caller gets a `QueuePermissionError`. From SQL, `queues.send('send_welcome', '{...}'::jsonb)` runs in your transaction.

The `send` rule applies to SQL too. SQL inside an API request has that request's claims. A direct connection (`psql`, pg_cron) has no token and is refused unless `send` is `Public`. To send as the service role from one:

```sql
BEGIN;
SELECT set_config('request.jwt.claims', '{"role":"service_role"}', true);
SELECT queues.send('send_welcome', '{"userId": "4f6d0c1e-8a2b-4c3d-9e5f-1a2b3c4d5e6f", "locale": "en"}');
COMMIT;
```

In a pg_cron command, use the two `SELECT` statements without `BEGIN` and `COMMIT`. Never do this inside an API request: the rest of the transaction would have the service role's access.

Over HTTP: `POST /rest/v1/rpc/send` with `Content-Profile: queues` and `{ "queue": "send_welcome", "message": {...}, "delay": "10 minutes" }` (`delay` is optional).

## Which consumer to use

- **Handler** (declare it): no process to run. Use it for short jobs that fit in an edge function.
- **`consume()`**: your own long-running process. Use it when you already run a worker, or the work does not fit a function.

## Handler

Supatype calls the function with `{ "queue": "send_welcome", "messages": [{ "id", "attempt", "message", "sentAt" }] }`. It answers `{ "ack": ["id"], "retry": [{ "id", "after"? }], "dead": [{ "id", "reason"? }] }`.

- Every key is optional. **A message not named is retried**, so `{}` retries the whole batch.
- A non-2xx answer, a timeout or a body that does not parse retries the whole batch.
- An id outside the batch is ignored and logged.
- The function cannot be called from outside: without `Authorization: Bearer <service role key>` a request gets 403 `queue_handler`, on every method and path under `/functions/v1/<name>` and for MCP tools backed by it. An `apikey` header alone or a user's token is not enough. A push that adds a handler applies this within 10 seconds.
- Supatype sets `X-Supatype-Schedule` (`queue:<name>`, or a timed job's name) on its own calls and removes it from every request sent to the API, so a function can trust it. Do not expose the functions worker's port. Needs server 2.33.0 or later.<!-- TODO-VERSION -->
- A message holds whatever its sender put in it: check the values before acting on them.
- Runs appear in job history as `queue:send_welcome`.

```ts
type Batch = {
  queue: string
  messages: { id: string; attempt: number; message: { userId: string }; sentAt: string }[]
}

// Your code. It must be safe to run twice for one user.
async function sendWelcome(userId: string): Promise<void> {
  console.log(`welcome ${userId}`)
}

export default async function handler(req: Request): Promise<Response> {
  const { messages } = (await req.json()) as Batch
  const ack: string[] = []
  const retry: { id: string }[] = []
  for (const m of messages) {
    try {
      await sendWelcome(m.message.userId)
      ack.push(m.id)
    } catch {
      retry.push({ id: m.id })
    }
  }
  return Response.json({ ack, retry })
}
```

## Consume

```ts
for await (const batch of client.queues.sendWelcome.consume({ batchSize: 10, signal })) {
  for (const m of batch.messages) {
    try {
      await handle(m.message)
      batch.ack(m)
    } catch {
      batch.retry(m) // or batch.retry(m, { after: "1 minute" }), or batch.dead(m, reason)
    }
  }
  await batch.flush()
}
```

A message is `{ id, attempt, message, sentAt, visibleAt }`. It needs the `receive` rule.

- Marks are sent by `flush()`, or when the loop asks for the next batch or is left. That includes `renew`: for slow work call `batch.renew(m)` and then `await batch.flush()`.
- `flush()` resolves with the marks that could not be applied, as `{ id, error }[]`, which happens when a message's visibility lapsed. `consume({ onUnapplied })` receives each of them, including those from the loop's own flushes. Neither ends the loop.
- The loop polls with a 1 to 30 second backoff even while the realtime wake-up channel is connected, so a retried message can arrive up to 30 seconds after its backoff.
- Leaving the loop sends the marks and releases the messages still held.

## Dead letters

After `attempts` deliveries, or when marked `dead`, a message is kept with its reason. Studio's Queues item requeues or deletes them. From a server, `queues.requeue` and `queues.delete_dead` do the same with the service role.

## Where they run

Docker development, self-hosting and Supatype Cloud (every tier). Native `supatype dev` on Linux and macOS with pg_topics 0.2.1 or later. Not native dev on Windows.
