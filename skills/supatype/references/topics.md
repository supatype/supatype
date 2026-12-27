# Topics

A topic is a durable, ordered event log that lives in the project's own Postgres. It is built for up to about 2,400 publishes a second, one per transaction, which is the most its author measured on one machine, and that rate is shared with everything else the database does. It is not for firehose workloads. Beta: APIs and config may change between releases.

Full page: https://supatype.com/docs/topics

## When to pick a topic

- You want an event log in your database, in your backups, under your roles, that you can query with SQL.
- Events for one key must stay in the order they were published.
- Several consumers each need to read the whole log on their own, with their own position (consumer groups).
- You want typed `publish` and `consume` on the client and a Topics view in Studio.

Do not pick a topic for webhook retries or email sending: those need delayed delivery and backoff, which a [queue](queues.md) has and a topic does not. Past the rate below, use a message system built for it.

## Declare a topic

A topic is a type in the schema, like a model or a channel. `supatype push` creates the queue table, a check that rejects an event that does not match, and the generated functions that guard it. They live in a `topics` schema that the API serves as functions only. The queue tables get no API grants.

```ts
import type { Any, Private, Role, Topic, UUID } from "@supatype/types"

export type OrderEvents = Topic<"order-events", {
  event: {
    orderId: UUID
    status: "placed" | "paid" | "shipped" | "cancelled"
    total: number
    note?: string
  }
  key: "orderId"            // optional: events with one key stay in publish order
  bands: 4                  // optional, 1 to 1024, default 4, fixed at creation
  retention: "30 days"      // optional, default "7 days"
  durability: "durable"     // optional: relaxed, durable or replicated
  access: {
    publish: Any<[Private, Role<"api">]>
    subscribe: Role<"worker">
  }
  groups: {
    fulfilment: Role<"worker">
  }
}>
```

- An event field can be `string`, `number`, `boolean`, `UUID`, `Timestamp`, a union of string literals, an optional field, a nested object, or an array of these. Anything else is refused at push.
- `retention` is a whole number of at least 1 and a unit: `second`, `minute`, `hour`, `day` or `week`, singular or plural (`"2 weeks"`). No months or years.
- `key` must name a top-level `string` or `UUID` field of the event. A key is text of 40 characters or fewer.
- Pushing creates the topic. Removing the declaration, or changing `bands` or `key`, drops the topic and recreates it, and the log is lost. Push warns about this and asks for consent first. `retention` and `durability` change in place.

## Access rules

A topic takes `publish` and `subscribe` rules, and a rule for each consumer group. The rules are `Public`, `Private`, `LoggedIn`, `Role<...>` and `Any`, `All` and `Not` over those. A rule that needs a row, such as `Owner` or `Rows`, is a type error, because a topic has no row.

`Private` means the service role only. An operation you leave out is denied to everyone else. A consumer group must be declared to be used from the API.

## Publish

```ts
// Typed from the declaration after "supatype generate".
const { error } = await client.topics.orderEvents.publish({
  orderId, status: "placed", total: 10,
})
```

The property name is the topic name in camel case, so `order-events` is `orderEvents`. `publish` returns `{ error }` and does not throw. An event that breaks the declaration fails the publish and writes nothing. The shape check is a SQL `CHECK` on the queue table, so it holds for SQL publishers too. A caller the publish rule does not admit gets a `TopicPermissionError`.

A publish runs in its own request. Called from SQL in a function or hook, it joins your transaction, and a rolled back transaction leaves no event.

## Consume

```ts
for await (const batch of client.topics.orderEvents.consume({ group: "fulfilment" })) {
  for (const event of batch.events) await handle(event)
  await batch.commit()
}
```

`consume` takes a lease on the group, reads, and gives you a batch. The group moves forward only when you call `batch.commit()`, so delivery is at least once. A batch you did not commit is delivered again, and a restart resumes after the last commit. Make your handler safe to run twice on the same event.

- A new group starts at the oldest event. The lease lasts 30 seconds and the client renews it while it runs.
- It gives the lease up when you `break`, return or throw.
- Pass `batchSize` to cap the events in a batch, and an `AbortSignal` as `signal` to end the loop, even while it waits.
- When there is nothing to read, it waits for a wake-up from the realtime service. When the socket is down it polls, with a wait that doubles from one second to thirty. The wake-up carries no data, so a missed one costs latency and never an event. Joining the wake-up channel runs the same subscribe rule, so a caller the rule refuses gets no wake-ups.

Errors:

- `TopicPermissionError` (SQLSTATE 42501): the caller fails the topic's rule, or `group` is not declared. No events are returned.
- `TopicGroupBusyError`: another reader holds the group's lease. A group has one reader at a time.

## The ceiling

These are the extension author's numbers, from one AMD 5900X. They have not been measured by Supatype.

| Path | Rate |
| --- | --- |
| SQL publish, one per transaction, 8 clients, durable | 2,400 transactions a second |
| Stamper, which gives events their offsets, one per database | 70,000 to 100,000 rows a second |

One primary does all the writes. Standbys give failover and history reads only. A publish through the client is one HTTP request that runs one transaction, so expect the first row to be an upper bound, not a promise.

## What topics do not do

Read this before choosing a topic for a job.

- No Kafka port on Cloud Free, and none in native `supatype dev`. Use `client.topics` or SQL there. The full page says how to connect a Kafka client elsewhere.
- No state tables. A typed table holding the latest event per key is not offered.
- No Kafka transactions and no exactly once. Delivery is at least once.
- No compaction, so no keep-latest-per-key log. Retention is by time and drops whole partitions.
- No adding bands after the topic is created. Choose `bands` up front.
- No Kafka Connect, Schema Registry or Kafka Streams, which need compacted topics.
- No scheduled or delayed delivery, and no retries with backoff. Use a [queue](queues.md) for webhooks and email.
- One reader per consumer group. A group's speed is the speed of one consumer. Splitting a group's bands across readers is not offered.
- A key is text of 40 characters or fewer.
- One primary does all the writes. More machines do not raise the publish rate.

## In Studio

Studio lists topics beside models and has a Topics item in the left bar: an Overview of every topic, an Events view that shows one topic's events as JSON, and a Groups view with each group's position and lag. A Connect view shows the Kafka address and login, or says why there is no Kafka port. The `topics` schema shows in the database pages and the SQL runner.
