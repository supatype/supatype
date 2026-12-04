# Changelog

## 0.9.3

### Features

* **Private channels are enforced.** A channel the schema declares (`Channel<"lot:{id}", ...>`) is now
  judged for every socket, whether or not the client says `private`. The server asks
  `_supatype.realtime_channel_access(topic)` as the caller (their role and their claims) when a socket
  joins, caches the answer, and refuses a broadcast or a presence track the answer does not allow with
  no further database call. Before this, any holder of the anon key could join a channel, hear its
  broadcasts, send on it and appear in its presence. A declared channel is enforced at once, for old
  clients too, and `realtime.channels: "declared"` (or `REALTIME_CHANNELS=declared`, which can only
  tighten it) also refuses broadcast and presence on a channel nothing declares. A join that fails to
  reach the database is refused with a retryable message, never admitted.
* **Access is re-checked.** On a new token (a user whose access was taken away loses the channel, with a
  presence leave), on a schema push, when a table a channel's rules read changes (batched to one a
  second), and every `REALTIME_CHANNEL_RECHECK_S` seconds (default 300) as a backstop.
* **Send rules can check the event name and payload shape**, evaluated in the server on every
  broadcast from `_supatype.realtime_channel_send_checks()`, with no database call.
* **Broadcast from the database.** A row `_supatype.realtime_send` writes to `_supatype.realtime_outbox`
  is delivered as a broadcast to every member admitted to the channel.
* **Every refusal and withdrawal carries a `code`.** A `system` error frame now has a fixed, closed
  `code` (`join_denied`, `not_declared`, `does_not_fit`, `unavailable`, `shared_instance`, `withdrawn`,
  `send_denied`, `track_denied`, `payload_refused`, `refused`) beside the human `message`, so a client
  acts on the code and not on the wording. A refused broadcast or presence track uses `send_denied`,
  `track_denied` or `payload_refused`, which tell the client the channel itself is still healthy.
* The first frame of a socket carries `features: ["private_channels"]` so a client can tell this server
  from one that ignores the flag. A shared (multi-tenant) instance does not enforce channel rules and
  refuses a join opened as private.
* **Subscribers are told when changes were skipped.** When the slot is moved past a read that kept
  failing, every channel that receives row changes is sent one `system` frame with status `ok`, the
  code `changes_skipped` and its `channel`, so a client can read its data again. It is not a
  refusal and the channel stays joined; a client that predates the code ignores the frame. The first
  frame of a socket lists `changes_skipped` in `features`. What was skipped was never decoded, so
  every such channel is told, whichever tables the skipped changes touched.

### Bug Fixes

* **A large transaction no longer takes the database down.** The replication slot was read in
  wal2json format 1, which builds a whole transaction as one JSON document in the Postgres backend.
  One `UPDATE` of 103,000 rows on a table with `REPLICA IDENTITY FULL` could not be read inside the
  reading role's `temp_file_limit`, the read was retried every few seconds at the same position, and
  the backend grew until Postgres was killed for memory. The slot is now read in format 2, one row
  per change, through a cursor, 500 rows at a time, and each page is delivered before the next is
  fetched. The slot connection lifts `statement_timeout` and `idle_in_transaction_session_timeout`
  for itself, so a long read is not cancelled part way.
* **A read that keeps failing is given up on.** A failed read is retried after 1 second, then 2, and
  after 3 failures at the same slot position the slot is moved past everything waiting in it. The
  range is logged, and `ReplicationListener.onChangesSkipped` reports it. Subscribers do not receive
  the skipped changes, so a role with a small `temp_file_limit` still loses a transaction too large
  for it, where before it lost the database. They are told: see `changes_skipped` under Features.
* **postgres_changes:** a NULL column of a deleted or replaced row arrives as `null` in `old`, where
  it was left out.
* **postgres_changes:** `commitTimestamp` is ISO 8601, like the row's own `timestamptz` columns. It
  arrived in Postgres's text form (`2026-11-15 20:11:03.607447+00`), which Safari and Firefox read
  as Invalid Date.
* **A broadcast from the database to an undeclared topic is dropped when the mode is declared.** The
  effective mode is the stricter of the database's and `REALTIME_CHANNELS`, but a database send was
  judged only by the database, which knows only its own mode, so with the database open and the
  environment declared it still reached a service-role listener on an undeclared topic. It is now
  dropped before fan-out and logged once per topic.
* **A new token re-checks every held channel.** A channel joined with the service role records no
  declaration, so a token change re-checked only declared channels and left it with the service
  role's rights after the socket switched to a user token. Every held channel is now judged again.
* **The channel catalog is read again at the timed re-check.** It was read at start and after a push
  the watcher saw, so a missed push left a stale mode, stale content checks, or "no channel functions"
  from before the first push, which enforced nothing on any declared channel. The backstop re-check
  now re-reads it first.
* **postgres_changes payloads change shape.** Values now match what REST returns. `json` and `jsonb`
  columns arrive as the parsed value, where they were the JSON text. `timestamptz` arrives as ISO 8601,
  `2024-01-01T12:00:00+00:00`, where it was `2024-01-01 12:00:00+00`, which Safari and Firefox read as
  `Invalid Date`; `timestamp` is `2024-01-01T12:00:00` and `timetz` has a full offset. Microseconds
  are kept, and arrays of these types arrive as arrays. Every other array type is parsed too: `integer[]` and `double precision[]` to numbers, `boolean[]` to
  booleans, `bigint[]` and `numeric[]` to exact strings, `text[]`, `uuid[]` and `date[]` to strings, nested
  arrays included, where they arrived as `"{1,2}"`. A column filter on an array column is matched against
  the array written as Postgres writes it, `{a,b}`. A value that cannot be read is passed on as it came. Code that called `JSON.parse` on a json column must stop.
