# Changelog

There is no 0.4, 0.5 or 0.6 release: this package went from 0.3.6 straight to 0.7.0, on npm and as git tags, so
no entries are missing from this file.

## 0.40.0 (2027-01-02)

Ships with schema engine v0.21.0, server v2.42.1 and Postgres 18-20.7.1.

### Features

* **hooks:** a save of more than 10 calls to an `afterChange` or `afterDelete` hook now waits in a queue in your own database. Other hooks, webhooks, emails and content rebuilds carry on meanwhile. A restart carries on from the next part.
* **hooks:** later saves on the same table wait behind the large one for that hook, so older values do not arrive after newer ones. `waitForLargeSaves: false` lets them go straight out.
* **doctor:** `supatype doctor` shows how many large saves are waiting and how many calls are left.

### Bug Fixes

* **deploy:** `deploy rollback`, `deploy status`, `deploy logs`, `site rebuild test` and `site rebuild resume` ignored `--env` and used the linked default environment. A rollback meant for staging could act on production. They now act on the environment you name.
* **security:** a revoked app MCP key stops working within 10 seconds. It was 30.
* **server:** `/admin/v1` now checks the service role key the same way in every mode. A script that calls it on a local stack must send `SERVICE_ROLE_KEY` from `.env` as the Bearer token.

### Upgrade notes

* If you run your own server, let the hook queue empty before you go back to a server older than 2.42. `supatype doctor` shows what is waiting.

## 0.39.0 (2027-01-01)

Ships with schema engine v0.21.0, server v2.41.0 and Postgres 18-20.7.1.

### Features

* **emails:** the emails a model declares can now be sent, through the project's own mail account. Sending is off until you turn it on. On a self-hosted stack set `SUPATYPE_MAILER_RECORD_EMAILS=true` in `.env`. While it is off each email is recorded and not sent, then or later. Push once after you upgrade: that makes the `email` schema that holds designs and what was sent.
* **emails:** an email needs a published design. The server's admin API saves, publishes and restores designs. Studio has no page for them yet.
* **emails:** `when` takes the checks `neq`, `gt`, `lt`, `in` and `empty` as well as a plain value. Every check must be true.
* **emails:** `perAddressPerDay` sets how many times one address may get an email in a day. Left out, it is 5 for a field and has no limit for `env(NAME)`.
* **emails:** a project sends at most 100 an hour. The rest wait and go out as the hour frees up. `SUPATYPE_EMAILS_PER_HOUR` changes it.

### Bug Fixes

* **schema:** a negative number in a schema type was read as nothing, so `Default<Int, -5>` was dropped without a word. A project that has one gets that default on its next push.
* **versions:** scheduling a version now gives the same answer as publishing it, and a due schedule is skipped when the record's owner or tenant has changed.
* **security:** a trigger that checks who is calling now reads the role from the caller's token.

## 0.38.1 (2027-01-01)

Ships with schema engine v0.20.3, server v2.40.1 and Postgres 18-20.7.1.

See `UPGRADING.md`: an app that reads a failed function's error text may need a change.

### Bug Fixes

* **functions:** on a deployed project, a function that throws or does not load answers `500` with the same code, a general `message` and a `request_id`. The error's own text goes to the function's log, on a line that ends with that ID. `supatype dev` and `supatype functions serve` still answer with the text.
* **functions:** on a deployed project, calling a function that does not exist no longer lists the ones that do.
* **hooks:** a hook handler that throws now logs its error. Push once to apply this to a project.
* **auth:** PKCE sign-ins accept only `S256`, which the Supatype client already sends. `plain` is refused.
* **auth:** the OAuth discovery documents list the scopes the server really grants, and are served at the addresses clients look for on a custom domain.

## 0.38.0 (2027-01-01)

Ships with schema engine v0.20.3, server v2.40.0 and Postgres 18-20.7.1.

See `UPGRADING.md`: a hook that acts once for each save may need a change.

### Features

* **hooks:** a save of more than 100 rows, or more than 1 MB of them, reaches an `afterChange` or `afterDelete` hook in several calls, one after another and in order. `ctx.part` says which one a call is, and `ctx.saveId` is the same for all of them. A large save no longer runs the server out of memory.
* **hooks:** `rowsPerCall` on an after-hook sets how many rows each call carries, from 1 to 1,000.
* **hooks:** when three calls in a row of one save use up their retries, the rest are kept to replay without being tried. Replaying no longer gets stuck behind calls that cannot succeed.
* **schema:** a model can declare `emails`. This release does not send them, and push says so.

### Bug Fixes

* **hooks:** without logical replication an after-hook's `deliveryId` was missing although its type promised one. It now has one.
* **hooks, webhooks:** a relation with a read rule and column names of its own (`RelatedTo<Team, { columns: ["squad"] }>`) was still sent to after-hooks and webhooks. It is now left out. Push once to apply this to a project that has one.
* **schema:** an `Email` field on a `LocalizedModel` is typed as the single value it holds, not as a map of languages.

## 0.37.0 (2027-01-01)

Ships with schema engine v0.20.3, server v2.39.0 and Postgres 18-20.7.1.

### Features

* **functions:** a busy function starts more copies, up to one busy copy per CPU core of its worker, when memory allows. Calls that only wait keep to one copy, and extra copies stop after about a minute without calls or when another function needs the room. Each copy has its own globals and module state.
* **functions:** on a stop signal the worker drains in-flight calls before closing isolates, for up to `SUPATYPE_FUNCTIONS_DRAIN_MS` (default 4 s, maximum 60 s; Cloud sets 20 s). The worker reads its container limits from `SUPATYPE_FUNCTIONS_WORKER_CORES` and `SUPATYPE_FUNCTIONS_WORKER_MEMORY_MB`; without them each function keeps one copy.

### Bug Fixes

* **studio:** a hook that refuses a write with a message for the person saving now shows that message as the error banner on save, publish, unpublish, bulk delete, duplicate and the version history page.

## 0.36.0 (2026-12-31)

Ships with schema engine v0.20.3, server v2.39.0 and Postgres 18-20.7.1.

### Features

* **mcp:** the app MCP's tool list matches what the server serves, and its docs state the limits: up to 1 MiB of arguments per call, 50 records in a nested write, calls that wait for a turn instead of being refused, function error text reaching the agent, and new columns no longer breaking a connected agent.

### Bug Fixes

* **cli:** the stored Cloud login and `SUPATYPE_ACCESS_TOKEN` are sent only to the control plane they belong to. Native dev checks the pinned PostgREST archive's checksum before extracting or running it.
* **studio:** the slow query log reads through `public.supatype_slow_query_statements` instead of querying `pg_stat_statements` directly. CSV exports neutralise spreadsheet formulas, preview addresses must be `http` or `https`, and the Studio dev server and dev compose gateway bind to loopback by default.
* **storage:** an upload accepts one `Content-Type` and serves anything else as an octet-stream attachment, and the storage quota is checked again under a project lock when an upload commits.
* **realtime:** a tier 1 `INSERT` or `UPDATE` is also judged against the generated row predicate on the WAL row.
* **site-builder:** log filtering redacts secret values and the lines that carry them.

## 0.35.0 (2026-12-30)

Ships with schema engine v0.20.3, server v2.37.0 and Postgres 18-20.7.1.

0.34.0 was not published, so this release carries its changes too. **Read the 0.34.0 notes below before you upgrade.** Pushes ask before they fill rows or widen access, and CI jobs may need `--yes`.

### Features

* **studio:** **Publish changes** lists every edit waiting to go live and publishes the ones you choose together.
* **studio:** auto save can be switched on while you edit a record. It is off until you turn it on.
* **studio:** a page a host adds can hold Studio's content, data, users and functions pages, and edit a record beside the site it is on.
* **studio:** the data page puts its table list above the rows on a phone.
* **visual-editor:** works in a preview drawn inside another page, and can show edits that are saved but not published there.
* **schema-extract:** a compile can return the same typed client files the CLI writes.
* **templates:** three starting points for an app builder: a web app, a brochure site and a mobile app.
* **skills:** the Supatype skill gains a catalog of what the platform does, with a recipe for each part.

### Bug Fixes

* **studio:** every save updates the count of edits waiting to be published. A save of a global, a record without drafts or a cell in the data page did not.
* **types:** an auth setting that ends with a backslash is refused with a message. It broke the line after it in the server's `.env` file.
* **cli:** when Deno cannot be started, the error says why.
* **site-build:** a source can be installed exactly as its lockfile says, with no install scripts, when the platform asks for it.
* **client:** sign-in and consent screens open web and app addresses only.
* **functions:** the worker reads its settings once, when it starts.
* **auth:** every way of registering a sign-in client holds its redirect addresses to one rule. See the upgrade notes if you register clients yourself.

## 0.34.0 (2026-12-30)

Ships with schema engine v0.20.3, server v2.35.0 and Postgres 18-20.7.1.

**If you run 0.33.1, upgrade.** It ships an engine that refuses a push that fills existing rows with a placeholder or lets a role do more on an existing table, and a CLI that cannot ask about it. On a local Docker stack, `supatype push`, with or without `--yes`, and `supatype dev` stop at that refusal.

**CI jobs may need `--yes`.** Without a terminal, `supatype push` and `supatype deploy` now exit 1 rather than apply a change they would ask about. `deploy --app-only` and `deploy --skip-build` push no schema and are unaffected. The steps are in `UPGRADING.md`.

### Features

* **cli:** `supatype push` asks before it fills existing rows with a placeholder (a required field with no default, added to a table with rows), lets `anon` or `authenticated` do more on a table that exists, or locks a large table to rewrite it. It names the rows, the role or the table. This holds for the local stack, a linked server, Supatype Cloud and `--connection`.
* **cli:** `supatype deploy` asks about the same changes, and about dropped data, which it used to delete without a question. It asks before anything is sent or built.
* **cli:** `supatype dev` fills rows and widens access without asking, and prints what changed. It still asks before it drops data or locks a large table.
* **mcp:** the `push` tool refuses these changes until the call carries `confirmDestructive: true`, and says what would change.

### Bug Fixes

* **functions:** a call is no longer stopped for a CPU or memory limit it did not break. Many small calls to one function could add up to one call's limit and be stopped with a 546, and a busy machine could stop an idle function.
* **engine:** a push no longer depends on the database's or the role's default for backslashes in strings.

## 0.33.0 (2026-12-29)

Ships with schema engine v0.19.0, server v2.34.0 and Postgres 18-20.7.1.

**The functions worker now answers its internal routes only to the server.** Model hooks, the log tail and the function list used to answer anyone who could reach the worker's port. The server now signs each call to them with a secret of the project's own, and the worker refuses a call without a good signature. A signature works once, for 60 seconds. Ordinary function calls and health checks are unchanged.

**On self-host, update the CLI and run `supatype self-host compose up -d`.** The CLI adds `SUPATYPE_WORKER_SECRET` to `.env` and recreates the server and the worker together. Do not upgrade with `compose restart`, which keeps the old file and the old images. If you write your own compose file, pass the secret to both services and move the server's image first. The steps are in `UPGRADING.md`.

### Features

* **functions:** the worker refuses model hooks, the log tail and the function list unless the call is signed with the project's `SUPATYPE_WORKER_SECRET`. The CLI makes the secret, and gives it to the server and the worker in `supatype dev`, `supatype functions serve` and self-host.
* **functions:** function code can no longer read the project's `.env*` files or the CLI's credentials in `.supatype/`. On Linux it cannot read `/proc` or `/sys` either, which gave away the worker's whole starting environment. This stops mistakes and most dependencies, not code that sets out to get around it. Do not run code you do not trust.
* **cli:** a server older than 2.34.0 is refused, in `versions.server` and in a `SUPATYPE_SERVER_IMAGE` tag, because it does not sign its calls and every hooked write would fail.

### Bug Fixes

* **functions:** in `supatype dev`, one line of function output over 64 KB no longer stops the worker from answering.

## 0.32.0 (2026-12-28)

Ships with schema engine v0.19.0, server v2.33.1 and Postgres 18-20.7.1.

**Queues are new.** A queue holds messages a sender adds to and a worker takes one at a time, with retries and a dead letter table for the ones that keep failing. Declare one in your schema with `Queue<>`, push, and then send, receive, settle and release messages from the client, from a function, or from SQL. Studio has pages for a queue's messages, its handlers and its dead letters. Realtime wakes a waiting worker the moment a message lands, so it does not poll.

**On self-host, upgrade your database image, then run this once as `supatype_admin` in the project database** to pick up the Postgres 20.7.1 hardening:

```sql
ALTER EXTENSION pg_keyspace UPDATE;
```

### Features

* **queues:** declare a queue with `Queue<>` in your schema, the way you declare a Topic. A push creates the queue's tables and access rules and the `send`, `receive`, `settle` and `release` calls in the `queues` schema. A push stops if a queue names a handler function that does not exist. `supatype init` now shows a commented-out `Queue<>`. A queue is not available on a native Windows database, which has no `pg_topics`.
* **queues:** the client consumes a queue with a loop that receives a batch, runs your handler, and settles or releases each message. A function can be the handler. A queue's retry backoff may be zero, which retries at once.
* **studio:** Studio has Queues pages. They show each queue's messages, the functions that handle it, and its dead letters, and let you requeue or delete a dead letter. The SQL editor can read the `queues` schema.
* **functions:** one function can set its own CORS. `functions.settings.<name>.cors` takes `{ origins: [...] }` to replace the project's origins for that function, or `"self"` to handle CORS in the function's own code. An embeddable widget can reach one function without opening every endpoint to its site.
* **cli:** a push refuses to start when another push was planned after the schema you hold, and names it, so two people do not plan over each other. The CLI sends the newest migration it knows with the push, and the engine applies nothing if a newer push has landed. `--force-over-newer` goes ahead anyway. `deploy --local` to an external database makes the same check.

### Bug Fixes

* **cli:** a push, a `functions deploy` and a `pull --deployed` refuse to overwrite any agent's work, not only the hosted MCP's. Before, work from any other agent was overwritten with nothing said. When Cloud names the agent, the refusal says which one it was.
* **self-host:** `supatype push --run-hooks` fires the after-hooks. Before, the flag was accepted and then dropped, so a push ran its data migrations with no hooks and said nothing.
* **self-host:** the server gets 90 seconds to stop, and stops before the functions worker. Before, Docker killed the server after 10 seconds while it was still draining, so in-flight work was lost and its queue messages were handled again.

## 0.31.2 (2026-12-28)

Ships with schema engine v0.18.1, server v2.32.0 and Postgres 18-20.6.2.

**Upgrade if your schema restricts who may read a field.** Postgres 20.6.1 and 20.6.2 close several ways to read the hidden value.

**If your schema has a Topic and your database was made by 0.31.0 or older,** run this once as `supatype_admin` in the project database after you upgrade, unless you already did for 0.31.1. Without it Postgres logs about 40 warnings a second, and share groups and delayed publish are missing. Topics made on 0.31.1 or later do not need it.

```sql
ALTER EXTENSION pg_topics UPDATE;
```

### Bug Fixes

* **postgres:** a restricted field is hidden in a table read through a simple SQL function in `FROM`, which is how the API calls a function that returns rows. Before, such a function returned the real values.
* **postgres:** a restricted field is hidden from a role that runs its own SQL in `GROUP BY` (Postgres 18), in `MERGE` out of the table, in a subquery in a window frame or `TABLESAMPLE`, when a query plan made for a role that may read it is used again, and when the schema changes while the query is planned.
* **realtime:** a token with a claim reserved for Supatype's own services is refused wherever realtime reads one, including the `auth` message on an open socket.
* **push, deploy:** a push from a branch that lacks the newest pushed schema stops and names that push, instead of undoing it. `--force-over-newer` goes ahead anyway. In CI, set `fetch-depth: 0` on `actions/checkout` to get the check. Schema changes that were pushed but never committed stop other people's pushes until they are merged.
* **studio:** every request a Studio opened on a staging or preview environment makes names that environment. Before, running a schedule, invoking a function, sending as a user, and the member, secret and admin pages reached production on Cloud. Images, signed file links and preview links still open production's copy.
* **push:** a project with `admin.richText` in its config pushes to Cloud. Before, the push stopped with "richText is not a settings section".
* **init:** the starter page has the current tagline, and its Documentation button opens the docs.
* **access rules:** a rule that looks up its own table compares the row being read. Before, it could compare the table being searched with itself, so it could allow more than you wrote. Push your schema again after upgrading to replace the stored rules.
* **realtime, hooks:** live updates and after-hooks recover on their own after Postgres drops their place in the change stream, for example after a database failover. Changes made while it was lost are not replayed.
* **db check:** finds a missing `graphql_public` schema and missing `service_role` grants on a Postgres that is not our image, and `--fix` repairs them. It asks before SQL that opens existing tables to a role, and with no terminal it needs `--yes`. A database without `graphql_public` now makes the command exit 1.
* **generate:** running the engine from an image no longer writes `.supatype/self-host` or reads `.env`.

### Features

* **sites:** `site.frameAncestors` in `supatype.config.ts` lists the other sites that may show your hosted site in a frame. Without it, only the site itself and Studio may. Self-host only for now: Supatype Cloud refuses a push that sets it until Cloud supports it.

## 0.31.1 (2026-12-26)

Ships with schema engine v0.18.0, server v2.30.0 and Postgres 18-20.6.0.

### Bug Fixes

* **mcp:** a `subscriptions/listen` request to the platform MCP answers at once. Before, it was held open until the gateway gave up with a 504 after 60 seconds.
* **postgres:** pg_keyspace 0.7.2 limits how much a client can make the cache port buffer. Before, a client that had not logged in could make the worker inside Postgres use memory without limit. The self-host stack publishes that port to its own containers only, so this matters most if you published it yourself or run the image or the extension on its own. Before `AUTH`, an oversized command now closes the connection instead of answering `NOAUTH`.
* **postgres:** commands and replies larger than the TLS buffers work on the cache port over TLS. A large command reset the connection, and a large reply stalled.
* **schema:** a model's `indexes` are read in full or refused. Before, an unknown option such as `where` was dropped, so a unique index meant for some rows covered every row, and type aliases were skipped. Before you upgrade, note that:
  * a schema with an unknown or unreadable index option fails until you correct it.
  * an index declared through a type alias, skipped until now, is created on the next push. If it is unique and the table holds duplicates, Postgres refuses it.
  * an index that had lost a field or its `unique` changes on the next push.
* **pull:** a drafted schema has only the columns a table has. A table with `created_at` and no `updated_at` was drafted with both, an `updated_at` alone was left out, a nullable timestamp was drafted as required, and a column named like a slug was drafted from a `title` the table did not have.

### Features

* **mcp:** the app MCP describes rich text and blocks fields, so an agent writes a value the database accepts. A rich text field is a Lexical document, with the block node shape and the allowed block names when it holds blocks. A blocks field is an array of `{ type, data }` with the allowed names. Nested and localised fields are described too.
* **postgres:** pg_topics 0.2.0 adds share groups, which lock, retry and reject records one at a time with a dead letter table, and delayed publish with `not_before`.

## 0.31.0 (2026-12-25)

Ships with schema engine v0.18.0, server v2.29.0 and Postgres 18-20.5.2.

### Features

* **studio:** Galley, a full-screen visual editor for records with block fields. One switch moves between Page, your own site's page framed in the editor, where you click a block to edit it in place; Blocks, the record as a document you type into, drag by a handle and add to with + or `/`; and Form, every field. A sidebar holds the record's fields and the selected block's, and the title switches between the model's records. Try it with no account at supatype.com/galley.
* **studio:** image blocks have Replace and Remove, and each block list ends with a "Type / to choose a block" line, in Blocks and on the page.
* **visual-editor:** `@supatype/visual-editor` lets a React site mark its blocks so Galley can select, move, add and edit them on the page.
* **studio:** rich text fields can hold blocks, and blocks can nest inside blocks.
* **engine:** a CHECK holds every Blocks and rich text column to the blocks it declares, so a row the schema does not allow is refused. Needs engine v0.18.0; the CLI refuses a schema with nested blocks on an older pinned engine.

### Bug Fixes

* **self-host:** Studio's Topics pages load. The overview, Groups and Events failed with `permission denied for view consumer_lag`, because the login Studio reads through had no access to pg_topics. An existing database gets it when it restarts on Postgres 20.5.2.
* **studio:** "Retry failed records" on the Topics sync errors page works on Supatype Cloud, where it was always refused.

## 0.30.0 (2026-12-24)

Ships with schema engine v0.17.1, server v2.29.0 and Postgres 18-20.5.1.

### Features

* **studio:** Topics has a Connect page. It shows the Kafka bootstrap address, security protocol, SASL mechanism, username and CA file, each with a copy button, the project's Kafka topic names and a `kcat` command that reads one. With no Kafka port it says why: on Cloud Free the port is on Pro and above, and on self-host it says how to open one. Needs server v2.29.0.
* **dev, self-host:** when the compose file publishes the Kafka port, the server is told the address (`SUPATYPE_KAFKA_BOOTSTRAP`) and the CA path (`SUPATYPE_KAFKA_CA_FILE`), so Studio can show them.

### Bug Fixes

* **dev, self-host:** a `$` in a project, functions or static folder path is no longer read by compose as a variable in the bind mounts.

## 0.29.0 (2026-12-23)

Ships with schema engine v0.17.1, server v2.28.0 and Postgres 18-20.5.1.

### Features

* **topics:** a schema that declares a topic opens a Kafka port in Docker `dev` and in `self-host up`. It is on 127.0.0.1 only, on 9092 unless `SUPATYPE_KAFKA_PORT` says otherwise, speaks TLS with SASL `PLAIN` (a Postgres role and its password), and needs `supatype/postgres` 20.5.0 or later. The CLI keeps a local CA in `.supatype/kafka/`, and a client trusts `ca.crt`. `dev` and `self-host up` print the bootstrap address, the CA path and the login hint. Nothing is opened for a schema with no topic or for an external database.
* **topics:** on Supatype Cloud, Pro and above have a Kafka port at `kafka.supatype.io:9092`, with the same username and password as a direct database connection through `db.supatype.io`.
* **dev:** topics work in native `supatype dev` on Linux and macOS, with no Kafka port. On Windows, native dev refuses a schema with a topic before it pushes and points at Docker, because pg_topics cannot be built for Windows. The CLI pins Postgres 18-20.5.1, which bundles pg_topics 0.1.4 in the Linux and macOS archives.
* **init, examples, docs:** `supatype init` includes a commented-out `Topic<>` example, the kitchen-sink example publishes and consumes a topic, and the README, the schema and client docs pages and the agent skill cover topics.
* **docs:** the Cloud MCP server is described, and the Claude Code plugin uses it.

### Bug Fixes

* **generate:** `supatype generate` emits `SupatypeTopics`, so `client.topics.<name>` has typed events and accepts only declared consumer groups. Nothing is emitted when no topic is declared.
* **client:** a topic consumer renews its lease with `topics.hold` instead of claiming the group again. A renewal used to issue a new lease id, so a read or commit sent with the old one failed with "the lease ... is not held", most often on an idle consumer. Needs schema engine v0.17.1.
* **topics:** Kafka clients built on librdkafka older than 2.11.1, such as most `kcat` builds, can log in (Postgres 20.5.1). A Kafka client can no longer delete, add partitions to or reconfigure a topic Supatype manages.

## 0.28.0 (2026-12-22)

Ships with schema engine v0.17.0, server v2.28.0 and Postgres 18-20.4.1.

### Features

* **docs:** a Topics page with the ceiling and what topics do not do.
* **studio:** the topics sync errors page can retry, and a stalled sync shows on the topics overview and the dashboard.

### Bug Fixes

* **studio:** Connect snippets are model-aware.
* **cli:** every key typed faster than a prompt redraws is kept.
* **docs:** the link checker passes against the docs the live site serves.

## 0.27.0 (2026-12-21)

Ships with schema engine v0.17.0, server v2.28.0 and Postgres 18-20.4.1.

### Features

* **studio:** a host that embeds Studio can supply its own zero-model guide.

## 0.26.0 (2026-12-21)

Ships with schema engine v0.17.0, server v2.28.0 and Postgres 18-20.4.1.

### Features

* **topics:** declare a `Topic<>` in the schema, a durable ordered event log in the project's database. `client.topics` publishes and consumes it, with consumer groups that keep their own position and a realtime wake-up that carries no data, so a missed one costs latency and never an event.
* **studio:** a Topics section with an Overview, an Events view and a Groups view, a dashboard health card, and topics in the schema view.

### What topics do not do

* No Kafka port. The extension can speak the Kafka protocol, but the listener is off in local development and in self-hosting, and there is no connect panel. Use `client.topics` or SQL. (0.29.0 opens a Kafka port in Docker development and self-hosting.)
* No state tables. A typed table holding the latest event per key is not offered.
* No Kafka transactions and no exactly once. Delivery is at least once.
* No compaction, so no keep-latest-per-key log. Retention is by time and drops whole partitions.
* No adding bands after the topic is created. Choose `bands` up front.
* No Kafka Connect, Schema Registry or Kafka Streams, which need compacted topics.
* No scheduled or delayed delivery, and no retries with backoff. Use something else for webhooks and email.
* One reader per consumer group. A group's speed is the speed of one consumer. Splitting a group's bands across readers is not offered.
* A key is text of 40 characters or fewer.
* One primary does all the writes. More machines do not raise the publish rate.

### Bug Fixes

* **release-train:** the engine's own-container tests run on the train's Postgres.

## 0.25.0 (2026-12-21)

Ships with schema engine v0.16.0, server v2.28.0 and Postgres 18-20.3.0.

### Features

* **schema-compile:** the compile image evaluates `supatype.config.ts` and returns it as JSON, and answers a config-only request, so Supatype Cloud can read a branch's config before it knows the schema entry. A run that compiles never evaluates a config, and an evaluation leaves nothing running when it ends.
* **docs:** a Cloud page for GitHub pull request previews, and the environments list shows `pr-<n>` previews with their expiry.

## 0.24.0 (2026-12-20)

Ships with schema engine v0.16.0, server v2.28.0 and Postgres 18-20.3.0.

### Features

* **passkeys:** sign in with a passkey (WebAuthn) without a password. `signInWithPasskey()` on `@supatype/client`, and on the React, Vue, Svelte and Solid auth bindings, runs discoverable sign-in with no email or email-first when given an email. Studio's login page offers "Sign in with a passkey" when passkeys are enabled. The server adds `/passkeys/authentication/options` and `/passkeys/authentication/verify` with origin and RP ID checks, sign counter checks and the same MFA rules as password sign-in: a passkey session is AAL1 and still completes MFA step-up for AAL2 when the account has verified factors.

## 0.23.0 (2026-12-20)

Ships with schema engine v0.16.0, server v2.27.0 and Postgres 18-20.3.0.

### Features

* **tenanted:** mark a model `tenanted: true` and the engine gives it a tenant column read from the signed-in user's `app_metadata.tenant` claim, an index on it, and row security that keeps each tenant's rows away from every other tenant. Inserts take the caller's tenant, writes to another tenant are refused, and unique fields are unique per tenant. The service role still sees every tenant. `supatype push` refuses a tenanted model on an engine older than 0.16.0, which would ignore the option.

## 0.22.0 (2026-12-19)

Ships with schema engine v0.15.0, server v2.27.0 and Postgres 18-20.3.0.

### Features

* **rowcache:** a model with `cache: { rows: true }` is registered for the row cache whenever its schema goes live, not on its first PATCH. `supatype push` and a Docker `dev` save report what was registered. Any write, including psql, triggers, functions and `TRUNCATE`, now invalidates cached REST answers for the tables it touched.
* **server:** add `@supatype/server`, a server-side client with `transaction()` and `asUser()`. It is published with every release. Inserts and updates on a model that keeps drafts go through its drafts.
* **realtime, storage:** keep verifying tokens signed with the previous JWT secret for a bounded window after a rotation.

### Bug Fixes

* **server:** GraphQL introspection, max depth and max rows are enforced at the gateway.

## 0.21.0 (2026-12-19)

Ships with schema engine v0.15.0, server v2.26.0 and Postgres 18-20.2.0.

### Features

* **webhooks:** models can declare outbound `webhooks` with events, a URL and an env-named Standard Webhooks signing secret. `supatype push` validates them, the server delivers create, update and delete events with five attempts and jittered backoff honoring `Retry-After`, and Studio lists declared webhooks with delivery attempts and resend.
* **schedules:** timed job runs are stored in `integrations.job_runs` with tier-based retention, and Studio shows per-job run history with start, end, duration, status, trigger and error.
* **examples:** add an embedded Shopify starter example that uses the Shopify integration definition, App Bridge session-token exchange, a shop-scoped read rule and a Polaris product list.

## 0.20.0 (2026-12-17)

Ships with schema engine v0.15.0, server v2.25.0 and Postgres 18-20.2.0.

### Features

* **plugins:** add the Antigravity Marketplace plugin and platform MCP configuration, and document hosted platform MCP setup for Antigravity.
* **server:** add `POST /integrations/v1/connections/{integration}/reset` for the service role to clear a stored connection and reacquire its key on the next token-exchange sign-in.

## 0.19.5 (2026-12-17)

Ships with schema engine v0.15.0, server v2.24.1 and Postgres 18-20.2.0.

### Features

* **cli:** default to PostgreSQL 18 (`18-20.2.0`) for native dev and new Docker stacks, matching the Postgres 20.2.0 release; the image stays pinned in `release/images.json`.

### Bug Fixes

* **server:** reconcile missing first-copy sync rows for every stored connection of an integration on the leader tick when a push adds a source to an already-connected tenant, leaving existing state, cursor and backoff untouched.
* **server:** split comma-separated lists in integration path filters with the `|csv` suffix, so Shopify product tags from webhooks become arrays.

## 0.19.4 (2026-12-17)

Ships with schema engine v0.15.0, server v2.24.0 and Postgres 17-20.1.2.

### Features

* **cli:** `supatype projects create` prints the initial database password and its session and
  transaction gateway connection strings once. The password is not shown again; reset it with
  `supatype db reset-password` if it is lost.
* **studio:** the Connect panel's Direct tab explains Cloud's one-time initial database password
  and reset flow, and where self-hosted passwords live in Settings.
* **docs:** document Cloud database gateway connections, port and credential naming, TLS, the
  one-time initial password and the reset flow.

### Bug Fixes

* **studio:** copy buttons fall back to the legacy clipboard path on plain-HTTP local and
  self-hosted origins instead of silently doing nothing.

## 0.19.3 (2026-12-17)

Ships with schema engine v0.15.0, server v2.24.0 and Postgres 17-20.1.2.

### Features

* **types,cli,server:** an integration definition's `signIn` can set literal app metadata claims with
  `fixedClaims`, as `"app_metadata.<name>": value`. Configured claims may set roles, while token-derived
  `claims` still cannot set reserved keys. The server writes the values on every exchange and the CLI
  compiles them to the manifest.
* **types,cli,server:** a source `firstCopy` listing can use `{ style: "single" }` when its request
  returns the whole object on one page; `changes` listings keep cursor paging. The runner fetches one
  page without a cursor and treats the object at `items` as one item.

## 0.19.2 (2026-12-16)

Ships with schema engine v0.15.0, server v2.23.1 and Postgres 17-20.1.2. Native PostgreSQL 18 needs
the CLI to allowlist `wal2json`; the 20.1.x Postgres releases also ship pg_keyspace 0.6.1,
pg_topics 0.1.2 and the PG18 archive runtime fixes. 20.1.2 pins pg_graphql 1.5.12 so GraphQL
introspection stays on.

### Features

* **plugin:** ship the platform MCP in the Grok Build and Cursor plugin, add the OpenAI ChatGPT and
  Codex plugin package, and list the platform MCP in the Official MCP Registry.

### Bug Fixes

* **cli:** allowlist `wal2json` in native dev on PostgreSQL 18, so realtime creates its replication
  slot instead of starting with database changes off. The Docker image already set
  `output_plugin_libraries`.
* **release:** pin Postgres to `17-20.1.2`, which carries pg_topics 0.1.2, the PG18 archive
  fixes and pg_graphql 1.5.12 with GraphQL introspection on, and pin the server to v2.23.1.

## 0.19.1 (2026-12-15)

Ships with schema engine v0.15.0, server v2.23.0 and Postgres 17.2.22. Child shapes on a source and
the one-off connection key swap need server v2.21.0 or newer. Site source push and environment
settings sync need server v2.23.0.

### Features

* **cli,studio:** rebuild the static site when watched content changes. A model can declare the
  rebuild, Studio offers Rebuild now to roles that may run it, and a self-hosted deployment links
  to its rebuild target.
* **types,cli:** an integration source's `shape` can place child rows for refetch, first copy and
  changes, with push checks for an unknown child, an empty path or an unmapped column.
* **cli:** pack project code a hook imports from outside its own folder into the upload, so shared
  code between functions and hooks no longer has to be copied into each hook. An import outside the
  project, missing files and more than 50 outside files per hook are refused.
* **cli:** `envs create preview` prints the preview cost and asks before creating the environment;
  `--yes` skips the prompt.
* **cli:** `site source push` packs the project's site source and uploads it to Supatype Cloud for
  site builds.
* **cli:** `pull --deployed` writes app MCP, publishing and realtime settings into
  `supatype.config.ts`, and `push` sends declared settings to Cloud. A `409 settings_differ` names
  the keys to pull first, and `--force-over-deployed` overrides it.
* **studio:** shared environment settings forms for app MCP, publishing and realtime, with source
  badges, read-only config-owned keys and validation.

### Bug Fixes

* **cli:** `deploy` says when it did not deploy the app because `supatype.config.ts` has no `build`
  section, and names the line to add. Under `--skip-build` it also says the schema step was skipped.
* **functions-worker:** load npm packages published from 180 minutes ago, instead of waiting a day,
  so a function pinned to a same-day release loads at once.
* **cli:** read the PostgreSQL major a release was built for from its release metadata.
* **self-host:** a hooks deploy clears the static site rebuild target only with `{}`.

## 0.19.0 (2026-12-14)

Ships with schema engine v0.15.0, server v2.20.0 and Postgres 17.2.22. Write rules, nested child
writes and aggregate versions need engine v0.15.0 and server v2.18.0. Integrations and timed jobs
need server v2.20.0 and Postgres 17.2.22, which creates the `integrations` schema.

### Features

* **integrations:** declare an integration once in `integrations/<name>` with `@supatype/types`
  (sources, erasure and session lookup). A push compiles it, checks it against the schema, and
  delivers its maps and secrets to Cloud and self-host. Models declare `source` and `erasure`.
  A push refuses a synced model with no refetch rule.
* **integrations:** a source's `columns` can stamp a value the connection's session lookup found,
  with `fromSession`. `integrationFetchMatching` in `@supatype/client/integrations` finds a
  connection's key by one of those values. The docs gain an Integrations page.
* **cli:** timed jobs call edge functions. A push refuses a job whose function is not deployed and
  names the `supatype functions deploy <name>` to run. Studio lists the jobs and runs one now.
* **cli:** `supatype keys encryption` manages the database encryption key, with a whole-key
  confirmation and `--key-stdin`.
* **types:** write rules. `Immutable`, `CreatedBy`, `UpdatedBy` and `inheritFrom` are read into the
  schema, and has-one children and aggregate version options (`include`, `labels`) are declared on
  the model. A push refuses an `inheritFrom` whose parent relation is not `Immutable`, and an
  include whose child rows could have readers other than the record.
* **client:** write a row and its child rows in one call. `supatype.versions(table)` lists, reads,
  compares and restores a record's versions, and `isWriteRuleRefusal` tells a write rule refusal
  apart from other errors.
* **react:** AutoForm edits child rows and saves them with the record in one request, against the
  version the form read. Immutable fields lock on edit.
* **studio:** history for a model without drafts. The consent page offers the `mcp:deploy` level
  when a client asks for it, and the grant list shows it.
* **cli:** `supatype pull --deployed` writes the deployed schema, hooks and functions, and refuses
  any file it should not write. `supatype push` and `functions deploy` stop over a change the
  hosted MCP deployed, unless `--force-over-mcp`.
* **cli:** `supatype functions deploy` and `functions env list|set|unset` take `--env <name>`.
* **schema-extract:** the schema extractor is its own package, `@supatype/schema-extract`, and the
  model summary builder is exported from `@supatype/shared`.

### Bug Fixes

* **cli:** `supatype push` fails when the first admin cannot be made, naming the admin and the
  database's reason. It exited 0 before, with no one able to log in to Studio. `supatype dev`
  warns with the same hint and keeps running.
* **cli:** a slow Docker no longer reads as a missing image.
* **cli:** the CLI no longer lists `typescript` as a runtime dependency.

## 0.18.0 (2026-12-11)

Ships with schema engine v0.14.2, server v2.17.0 and Postgres 17.2.21. A schema that uses
`membership` or `MemberOf<>` needs engine v0.14.0 or newer, and the CLI says so before it pushes.

### Features

* **types:** declare team membership once. A model can declare `membership` (the user, the group
  and an optional ranked list of roles), and any access rule can say `MemberOf<"org_id", "writer">`
  instead of a hand-written subquery per role.
* **schema:** relations to a model with a composite primary key, and drafts on such a model. Studio
  names, edits, links, publishes and deletes a record by every field of its key.
* **client:** `increment` and `decrement` add to number fields of one record in a single database
  call, so two callers never lose an add. Needs server v2.17.0.
* **client:** `upsert(row, { onConflict: [...] })` names the conflict columns, typed against the
  model's fields. The vue, svelte and solid mutation options pass it through.
* **studio:** on Cloud, Studio access is managed per organisation member in its own view. The Users
  page no longer offers a Studio access control that Cloud would refuse.
* **studio:** on a model with drafts, each many-to-many field says its links are saved at once,
  not held as a draft.

### Bug Fixes

* **cli:** the manifest and summary tell the server every field of a composite key, so an update or
  delete reaches one row, not every row sharing the first field.
* **studio:** the relation picker lists options when the project is reached through a path, as in
  Cloud Studio. It showed "No records found" for every relation before.
* **cli:** `supatype plugins search` exits 1 when the registry fails, rather than reporting no hits.
* **dev:** a service's run is timed from before it is started, so a slow machine no longer leaves a
  healthy service stopped as crash looping.

## 0.17.1 (2026-12-08)

Ships with schema engine v0.13.0, server v2.14.0 and Postgres 17.2.21.

### Features

* **studio:** the account link form offers the project's own sign-in methods. A project login that
  signs in with an OAuth provider, such as GitHub or Google, or with SAML single sign-on can now be
  linked, not only one with a password. `LinkAccountForm` takes an optional `signIn` prop, and
  `SignInMethods`, `providerLabel`, `studioSignInMethods` and `normaliseAuthSettings` are exported
  for hosts such as Supatype Cloud's consent page.

## 0.17.0 (2026-12-08)

Ships with schema engine v0.13.0, server v2.14.0 and Postgres 17.2.21.

### Breaking Changes

* **projects:** `supatype projects create` no longer takes `--tier`. Cloud ignored it and gives a
  project its organisation's tier, so a script that passes it must drop it.

### Features

* **react:** ready-made tables and forms, `@supatype/react/auto`. `<AutoTable model="post" />`
  draws a table with search, filters, sorting, paging, row selection, bulk actions and live
  updates, and `<AutoForm model="post" />` draws a form that creates or edits a record, checks
  it before sending and shows the server's refusal beside the field. Both are drawn from the
  model details in the new generated file `supatype/generated/models.ts`, passed once as
  `<SupatypeProvider client={client} models={models}>`. Also exported: `AutoInput`,
  `AutoSubmit`, `AutoButton`, `useRecordList`, `useRecordForm`, `useAutoField`, `FieldInput` and
  the 22 inputs. Docs: "Forms and tables".
* **push, dev, generate:** write `supatype/generated/models.ts`, the model details the tables and
  forms read, with a label and plural label for every model. It is regenerated with the types, so
  it always matches the schema.
* **react:** a value a field rule withholds from the signed-in person shows as a padlock in a
  table cell and in a form, where the field is also locked.
* **react:** restyle the tables and forms with class names, slot by slot, or swap the basic parts
  they are drawn with (`AutoPartsProvider`), so they can wear another design system.
* **react:** the code and rich text editors are off by default. An app that wants them installs
  CodeMirror or Lexical, imports `editors` from `@supatype/react/auto/editors` and passes it to
  `AutoPartsProvider`. An app that does not builds without those packages and gets plain text
  boxes.
* **react:** `AutoTable` and `useRecordList` take a linked record's field as a column
  (`columns={["title", "author_id.name"]}`), `paginate={false}` to read every row,
  `filterable` to hide or choose the filter controls, and a row type (`<AutoTable<Post> />`).
* **react:** `AutoForm` and `useRecordForm` take `returnRecord` to get the saved row back,
  `validate`, `setError` and `setMessage` for an app's own checks, and `record={row}` to edit a
  row already in hand. `useAutoField(name)` gives a control of your own a field's value, setter
  and error. `onSuccess` is told `changed: false` when a save had nothing to send. A required
  dropdown with no value starts blank, so left alone it sends nothing and the column default
  applies.
* **react:** `AutoInput` takes `label`, `help`, `prefix`, `suffix`, `widget` and `optionLabels`.
  A dropdown shows friendly words for its values (`in_progress` reads "In progress"), and so do
  table cells and filters.
* **react:** `useQuery` takes `count`, `search`, a list of `order` columns and `readKey`, and
  returns `maskedFields`. `useSubscription` takes `enabled`. A write through `useMutation` makes
  every `useQuery` of that table read again.
* **client:** `containsAny(columns, text)` on a query, to match text in any of several columns.
* **projects:** `supatype projects regions` lists the regions Cloud offers and marks the default.
  `projects create --region` is checked against that list before anything is created, and
  without `--region` Cloud picks its default.
* **mcp:** every tool `supatype mcp` and a project's app MCP serve has a title, which MCP
  directories require.

### Bug Fixes

* **projects:** `supatype projects create` defaulted to `eu-fsn`, a region Cloud does not run, and
  the refusal read "Request body does not have the expected fields". The regions now come from
  Cloud, and a refused value is named in the error.
* **labels:** a name with a run of capitals is no longer spelled out letter by letter: `APIKey`
  reads "API Key", not "A P I Key". A project with such a model or field name sees the new label
  the next time it generates.
* **self-update:** when a standalone update fails, the Homebrew route it offers is
  `brew install supatype/tap/supatype`. It said `brew upgrade supatype`, which upgrades nothing
  where Homebrew never installed supatype.
* **database:** pg_keyspace's read-only checks no longer take a transaction id.

## 0.16.0 (2026-12-05)

Ships with schema engine v0.13.0, server v2.12.0 and Postgres 17.2.19.

### Features

* **app-mcp:** nested writes. A model's `mcp` block takes `children`, keyed by its `HasMany`
  fields, with the `ops` an agent may run on that relation's records (`create`, `update`,
  `delete`), a `max` per call (default and ceiling 50) and `via` for a child with two
  `RelatedTo` fields back to the parent. The model's `_create` tool then takes a list of new
  children, and its `_update` tool takes `create`, `update` and `delete` lists. The parent and
  its children are written in one transaction as the signed-in user, so a record refused by its
  access rules, hooks or validators rolls back the whole call. Deleting children of a model that
  asks before deleting asks once for the call. A push refuses a declaration that cannot work and
  names the model and relation to fix. Studio's model MCP view shows each model's children.
* **functions:** the server gives each project's function calls a deadline and answers a failed
  call with a JSON error.

### Bug Fixes

* **app-mcp:** on a model that keeps drafts, `_update` always failed with `refuse_live_edit` and
  `_create` wrote a live row, skipping the draft. Both now write a draft, which goes live when
  someone publishes it.
* **push:** the question before a risky push names the changes with their risk level, such as
  `drop_column posts.title (DANGER). Proceed?`. It names up to two and counts the rest. Before,
  it said only "1 risky change(s) above", and the plan it pointed at could have scrolled away.
* **hooks:** `ctx.previous()` answers on the path the server routes it to.
* **studio:** the side rail's icons stay still when the rail opens.

## 0.15.0 (2026-12-04)

Ships with schema engine v0.13.0, server v2.10.0 and Postgres 17.2.19.

### Features

* **functions:** the functions worker can limit each call. `SUPATYPE_FUNCTION_TIMEOUT_MS` is a
  deadline for the whole call and `SUPATYPE_FUNCTION_FIRST_BYTE_MS` for returning the response;
  a call past either answers 504 `function_timeout`. `FUNCTIONS_HEAP_MB` caps the worker's heap.
  `GET /_health` is answered by the worker itself and is reserved, for a liveness probe. Every
  limit is off unless its variable is set, so a self-hosted stack is unchanged.
* **functions:** with `SUPATYPE_FUNCTION_MEMORY_MB`, `SUPATYPE_FUNCTION_CPU_SOFT_MS` or
  `SUPATYPE_FUNCTION_CPU_HARD_MS` set, each function runs in an isolate of its own, so one
  function that runs out of memory or spins no longer takes the others down. A call stopped by a
  limit answers 546 `worker_limit` with the reason, `memory` or `cpu`.
* **client:** `FunctionErrorCodes.FUNCTION_TIMEOUT` and `FunctionErrorCodes.WORKER_LIMIT`.
* **realtime:** subscribers are told when changes were skipped. The service sends each channel
  that receives row changes a `changes_skipped` notice, and the client hands it to
  `onChangesSkipped(callback)` on the channel, where an app reads its data again. The channel
  stays `SUBSCRIBED`. The Vue, Solid and Svelte `useSubscription` and `createSubscription` read
  their table again without app code, and React's `useSubscription` takes an `onChangesSkipped`
  option.

### Bug Fixes

* **realtime:** a large transaction no longer takes the database down. One `UPDATE` of 103,000
  rows on a table with `REPLICA IDENTITY FULL` could not be read inside the reading role's
  `temp_file_limit`, the read was retried at the same position, and Postgres was killed for
  memory. The replication slot is now read one row per change, 500 rows at a time. A read that
  fails 3 times at the same position is given up on: the slot moves past what was waiting, the
  range is logged, and subscribers get the notice above.
* **realtime:** a NULL column of a deleted or replaced row arrives as `null` in `old`, where it
  was left out.
* **client:** an OAuth sign-in keeps the provider's tokens. The session has `providerToken` and
  `providerRefreshToken`, and they stay on it through a token refresh and an MFA step-up. Before,
  the client dropped both, so an app could not call the provider's API.
* **push:** a push to a running self-host Compose stack restarts the functions worker when it
  writes `hooks/_supatype/hooks.ts` or `functions/_supatype/mcp-tools.ts`. Before, a new hook
  answered 503 and a new app MCP function tool answered "Module not found" until the worker was
  restarted by hand.
* **dev:** the file watch follows the folder `functions.path` names, where it only watched a
  folder called `functions/`.
* **self-host:** on Linux the server runs as the user who ran the CLI, so it can write the
  project's `.supatype` folder. Before, for any user other than 1000 the app MCP switches answered
  500 with "permission denied". Run as root, the server keeps the image's user and the CLI gives
  it the folder.

## 0.14.1 (2026-12-03)

Ships with schema engine v0.13.0, server v2.10.0 and Postgres 17.2.19.

### Bug Fixes

* **functions:** `supatype functions deploy` sends the shared modules a function imports, such as
  `../_supatype/mcp-tools.ts` and files under `_shared/`. Before, only the function's own folder was
  uploaded, so an app MCP function tool failed on Supatype Cloud and self-hosted deploy targets with
  "Module not found". Local stacks read functions from disk and were not affected.

## 0.14.0 (2026-12-02)

Ships with schema engine v0.13.0, server v2.10.0 and Postgres 17.2.19.

### Features

* **mcp:** app MCP phase 3. A schema can declare its own tools with `McpTool<>`:
  * Function tools run a function in `functions/`, built with the generated `mcpTool()` helper. A
    function tool answers only calls that come through the app MCP.
  * SQL tools are read-only SQL written in the schema (`sql`, or `sqlFile`). Push turns each one into
    a function Supatype owns, `supatype_mcp.<name>`, in every environment, Cloud included. It runs as
    the signed-in user under row rules and masks, with a 5 second limit. Push refuses SQL that writes,
    calls a function that can change data, reaches outside the database, or calls a `SECURITY
    DEFINER` function.
* **mcp:** `mcp.upsertKey` on a model gives it `<prefix>_bulk`. It creates or updates 1 to 50
  records in one transaction, and each row runs its own insert or update hooks and validators. A
  failure in any row writes nothing.
* **mcp:** on MCP 2026-07-28 with form elicitation, a delete (or a custom tool marked `destructive`)
  asks the person before it runs. Other clients keep the `confirm: true` argument, which is now
  optional.
* **studio:** API > MCP lists custom tools with a switch each, and documents their inputs. A model's
  App MCP tab shows `_bulk`.
* **vue, svelte, solid:** `<ConnectedApps />`, as React has. In Svelte it is
  `@supatype/svelte/connected-apps`.
* **self-host, dev:** the server gets a database login of its own for these calls,
  `supatype_mcp_data`, which can only act as the signed-in user. Its password,
  `SUPATYPE_MCP_DATA_PASSWORD`, is generated into `.env` when missing.
* **push:** warns when a field's write rule is wider than its read rule, because a field can only be
  written by callers who can also read it.

### Bug Fixes

* **cli:** a docker call that runs past its limit now ends every process it started before it
  returns, on Windows too. Before, only the top process was stopped, and what it started could keep
  running and hold the project folder.
* **dev, self-host:** Postgres gets time to finish its first start, and `dev` says clearly when the
  project database is missing, instead of failing later.

## 0.13.0 (2026-12-01)

Ships with schema engine v0.12.0, server v2.9.0 and Postgres 17.2.18.

### Features

* **mcp:** app MCP phase 2, with server v2.9.0. `_list` results carry hints on each field and page
  with a signed `cursor` that expires after 15 minutes, every tool declares its output schema, and
  a result is capped at 131072 bytes. A client can identify itself with a metadata document URL
  instead of registering. Per-project call limits come from `mcp.app.limits` in
  `supatype.config.ts`, which push validates and reports.
* **studio:** API > MCP shows the app MCP endpoint, the approval page and every exposed model. A
  switch per model and operation turns tools off at run time without a push, and connected OAuth
  clients can be revoked. Each model gains an "App MCP" tab listing its tools with their input and
  output schemas. The Connect modal's MCP tab is the Studio MCP, and a new "Your users" tab hands
  out the app MCP for Claude Code, Cursor and Claude Desktop.
* **react:** `<ConnectedApps />` lets an end user list and revoke their connected agents and MCP
  API keys, and create a key, which is shown once.
* **client, react, vue, svelte, solid:** the consent screen shows a client identified by a
  metadata document by its host. The Unverified badge stays for self-registered clients only.
* **mcp:** the app MCP tool list is derived in one place, `@supatype/shared/mcp-app-tools`, so
  `preview_app_mcp` and Studio list exactly the tools the server serves.

### Bug Fixes

* **push:** a push to the project's own self-host compose stack ends with the app MCP line, such as
  `App MCP: on at http://localhost:18477/mcp/v1, 1 model, 6 tools`, and the missing consent page
  warning, as every other push does. Before, it printed neither.
* **self-host:** stacks run `supatype/postgres` 17.2.18. Studio's SQL runner can schedule, list and
  remove its own `pg_cron` jobs, where before it failed with `permission denied for schema cron`.
  `net.http_post` calls from a stack whose database is not named `postgres` are sent, where before
  they stayed queued forever.

## 0.12.1 (2026-11-30)

Ships with schema engine v0.12.0 and server v2.8.0.

### Bug Fixes

* **cli:** the macOS binaries run again. On Apple Silicon, 0.11.0 and 0.12.0 were killed at launch
  (exit code 137, no message), whether installed by `install.sh` or Homebrew: the signature Bun wrote
  into them was cut off halfway. The Intel binary carried a signature that no longer matched it.
  Every macOS binary is now signed during the release and checked before it is published. If you are
  on 0.11.0 or 0.12.0 on a Mac, reinstall or run `brew upgrade supatype`, since the broken binary
  cannot run `supatype self-update`.
* **plugin:** the Claude Code and Cursor plugin installs again. Its manifest gave the skills
  directory as `skills`, which Claude Code refuses. It is now `./skills`.

## 0.12.0 (2026-11-30)

Ships with schema engine v0.12.0 and server v2.8.0.

### Breaking Changes

* **react, react-auth:** `@supatype/react` and `@supatype/react-auth` are typed against React 19's
  type definitions (`@types/react` 19), to match `@supatype/ui`. Nothing changes at run time and
  React 18 still works; a React 18 app with `@types/react` 18 may see new type-check errors until it
  moves its types to 19.

### Features

* **mcp:** the app MCP. An app built on Supatype can now serve its own end users an MCP server at
  `/mcp/v1` on its API URL, the same way it serves REST and GraphQL. It is off until you turn it on
  with `mcp.app` in `supatype.config.ts` (`enabled`, `name`, `instructions`, `consentUrl`,
  `dynamicRegistration`) and add an `mcp` block to each model you want exposed (`description`,
  `expose`, `toolPrefix`, `fields.only`, `fields.describe`, `confirmDelete`). Each exposed model gets
  typed tools (`<prefix>_list`, `_get`, `_create`, `_update`, `_delete`, `_publish`) plus `whoami`.
  End users sign in through OAuth with the app's own sign-in methods, or with a per-user MCP API key,
  and every call runs under the app's own access rules, field masks, hooks and validators.
* **push, diff:** push validates each `mcp` block and refuses unsafe exposure (writes on a `Public`
  rule, an operation with no access rule, `publish` without versions, unknown fields), prints
  `App MCP: on at <url>/mcp/v1, N models, M tools`, warns above 40 tools and when `consentUrl`
  answers 404. `supatype diff` lists exposure changes, with a newly exposed write or delete as a
  warning.
* **mcp:** the developer MCP gains `preview_app_mcp`, which lists the tools the app MCP would serve
  from the local schema.
* **self-host:** compose routes `/mcp/v1` and its metadata to the MCP service with the client's Host
  preserved, and tells the auth server about both MCP resources, each one's approval page and the
  dynamic-registration switch. The Studio MCP stays at `/mcp`.
* **client:** `auth.oauth` (`getAuthorization`, `approve`, `deny`, `listGrants`, `revokeGrant`) and
  `auth.mcpKeys` (`list`, `create`, `revoke`), plus a framework-free consent controller.
* **react, vue, svelte, solid:** `McpConsent`, the approval screen for the app MCP: React styled from
  `@supatype/ui`, Vue, Svelte (`@supatype/svelte/mcp-consent`) and Solid unstyled with a sign-in
  slot. Studio's consent view now uses it. `LoginForm` and `MagicLinkForm` accept a captcha token.
* **mcp-consent-page:** the default approval page the server serves at `/auth/v1/oauth/consent`,
  with the project's enabled sign-in methods, its app name and its captcha.

### Bug Fixes

* **cli:** the library entry no longer loads the client generator.

## 0.11.0 (2026-11-29)

Ships with schema engine v0.12.0 and server v2.7.0.

### Breaking Changes

* **schema, push:** a primary key the database does not fill (a typed key, such as
  `code: PrimaryKey<string>`) can no longer change, for any writer: the engine refuses the update
  with `Cannot change code on "countries": it is the record's key`. A push that would create a new
  model with a typed key is refused (`typed_primary_key`) unless the key is declared
  `NaturalKey<T>`. The recommended pattern is the default `id` plus `slug: Unique<Slug<...>>`.
  **To upgrade:** a model you already have is refused only on a database that does not have its
  table yet (a fresh environment, CI, a new `supatype dev`). Change its `PrimaryKey<T>` to
  `NaturalKey<T>`; nothing in the database changes.
* **self-host:** PostgREST runs with `PGRST_JWT_AUD=authenticated` on compose stacks and in native
  dev, so a token issued only for the MCP is refused on the data API. Sessions and the API keys
  work as before.

### Features

* **mcp:** `supatype mcp` starts the developer MCP, a local server over standard input and output
  that lets a coding agent search the bundled docs, read the schema and models, preview a diff and
  push. A push goes through the same path as `supatype push`, and a plan with a data-losing change
  needs explicit confirmation.
* **mcp, self-host:** compose runs the project MCP service at `/mcp` on the project's API URL, so an
  agent can read and edit content with the signed-in user's Studio role. Every self-host compose
  command generates `SUPATYPE_MCP_GATEWAY_KEY` in `.env` when it is missing, and `supatype init`
  writes one.
* **studio:** sign-out ends this device's session only. The account menu has a new Sign out
  everywhere item that ends every session, MCP sign-ins included.
* **studio:** the OAuth consent screen is one shared component, also used by Supatype Cloud.
* **pull:** a table's key is read from its real primary key, not from a column named `id`. A key
  the database does not fill is written as `NaturalKey<>`, one it fills as `PrimaryKey<>`.
* **studio:** a record with a typed key can be created in Studio: the key is entered on create and
  read-only after. Fields the database keeps for Studio editors (owner fields, `created_at`) are
  read-only for them in the record editor.
* **push:** the CLI asks the server's hook check before a schema is applied, so a staging or Free
  quota refusal stops the push before anything changes.

### Bug Fixes

* **admin:** `supatype admin create-user` calls only an admin an admin. Any other role prints
  "Studio user created with the <role> role."
* **studio:** the record editor sends only the fields that changed, and a protected-column refusal
  shows on the field it names.

## 0.9.3

### Features

* **push, diff:** `supatype push --dry-run` and `supatype diff --sql` print the full SQL a push would
  apply, after the change list, from the same engine call `supatype migrate` uses. A dry run applies
  nothing, asks nothing, records no rename, deploys no hooks and exits 0, and shows destructive changes
  with their risk comments without `--yes`. Supatype Cloud and a linked self-host server have no
  endpoint that writes SQL without applying it, so there they print the change list and say so.
* **storage:** the extractor reads `Folder<N>` as a bucket-rule operand and refuses it in a model's
  `access`, or with a position that is not a whole number from 1.
* **push, diff:** the access summary lists what each role can reach under the rules (new `effective`
  field, printed by `diff` and `dev`), so a `Private` model no longer reads as full CRUD. `after`
  is unchanged for `--json`.
* **push:** a warning names any field stored as jsonb because its TypeScript type has no column type
  (a single string literal, say). The mapping is unchanged.
* **generate:** the generated client declares the schema's channels as `SupatypeChannels`, keyed by
  pattern with each parameter's type (`"lot:{id}": { params: { id: string } }`), so
  `realtime.channel()` autocompletes `lot:${string}` and `lobby:${string}`. Names that match no
  declaration still type-check, since an `open` server admits them. Nothing is emitted when the
  schema declares no channel.
* **realtime:** declare private channels in the schema. `export type LotChannel = Channel<"lot:{id}",
  { params: { id: UUID }, access: { join, send, track } }>` takes the same rules as a model, with the
  channel's parameters standing where a model has columns (`In<"id", MyLots>`, and `Param<"id">`
  inside a `Rows<>` filter). `send` can also hold `Event<"bid">` and `Payload<"amount", { kind:
  "number"; min: 1 }>` inside `All<[...]>`, which the realtime server checks per message. A
  pattern's last segment can be `*`. A declaration is refused at extract time when its pattern and
  `params` disagree, when two declarations can match one topic, when `Param<>`, `Event<>` or
  `Payload<>` appear anywhere but a channel's rules, or when a rule names something that is not a
  parameter. Declaring a channel enforces its pattern for every client at once.
* **config:** `realtime.channels` is `"open"` (the default, so an existing project is unchanged) or
  `"declared"`, which refuses broadcast and presence on a topic no declaration matches. It reaches
  the database through push. `supatype init` writes `"declared"` for a new project.
* **diff, push:** list channel changes (added, removed, which operation's rule changed) and warn
  when removing a declaration or turning `declared` on takes broadcast and presence away. The lines
  appear once the engine reports them; an older engine says nothing.
* **push:** refuses a schema that declares channels, or sets `realtime.channels`, against a pinned
  engine older than 0.11.0 (`ENGINE_MIN_FOR_CHANNELS`). An older engine drops both keys, so the push
  would succeed with nothing enforcing the channels.
* **push, diff, doctor, adopt, dev, deploy:** a schema that declares channels or sets
  `realtime.channels` is sent only to an engine or server that lists `private_channels` in its
  capabilities, as identity columns already are with `identity_columns`. This is checked on its
  own, apart from the version floor above, so an older engine can never drop the channels in
  silence.
* **dev:** runs the same engine floor check as `supatype push` before applying a schema, native and
  Docker alike. It skipped it, so a pinned older engine took channels and enforced nothing.
* **push, diff:** warn when a channel's `send` rule tests only `Event<>` or `Payload<>` and nothing
  about the caller. Those nodes are checked by the realtime server and compile to TRUE in the
  database, so `send: Event<"bid">` admits every caller, anon included. The warning names the channel
  and suggests `send: All<[LoggedIn, Event<"bid">]>`. It is a warning, not an error, and is carried
  to the engine in the schema's `warnings`.
* **deploy:** a Cloud deploy's create call sends the site's manifest, each file's NFC path, size and
  sha256, and the app's `spa` flag (`build.spa`, or the framework's default), so the server can say
  which files it already holds. This is the first of four steps toward hosting the site on the
  project's own domain; until the server side lands, `deploy --app-only` against Cloud still ends
  without a live site.
* **deploy:** a Cloud deploy uploads only the files the server says it lacks (`missing`), each to
  `<uploadUrl>/<sha256>`, six at a time, so an unchanged build uploads nothing. Every call carries
  `Authorization`, `X-Org-Id` and `X-Supatype-Environment`, every upload's status is checked, and a 5xx
  or a dropped connection is retried three times. Any other refusal stops the deploy, naming the file
  and the server's reason, before finalize. Uploads used to go by path and their answers were never read.
* **deploy:** a Cloud deploy checks finalize and prints the site's own address (`https://<ref>.<domain>`)
  from its answer, not the control plane's API URL. A 502 `pointer_not_pushed` (the version is recorded
  but the project's server was not told) is retried three times, since finalize is idempotent, and then
  reported as "uploaded but not live". Any other refusal, such as `blobs_missing`, stops with the
  server's reason. Finalize's answer was never read before, so a failed finalize looked like success.
* **deploy:** Cloud's own tier limit decides how large a site may be. The CLI no longer stops a Cloud
  deploy at a fixed 500 MB; the server answers 413 and the deploy prints its reason (the site's size,
  and the limit for the project's tier). `deploy --local` and a self-hosted link keep the 500 MB check,
  since no server applies a limit there. The unused `commands/deploy-types.ts` tier table, which had no
  `growth` tier and was never read, is deleted.
* **deploy:** `deploy --preview` against a Cloud link is refused before the config is read or anything
  is built: "Previews are not available on Supatype Cloud yet". Deploy without `--preview` to publish to
  production. `--schema-only`, `--local` and self-hosted links are unchanged.
* **deploy:** a site over its plan's size is a soft limit and still goes live. When Cloud's create
  answer carries a `site_over_plan` warning, the deploy prints the site's size and the plan's in MB
  and "Upgrade your plan before <date> to avoid overage charges", on every deploy while over. Other
  warning codes print their message. Only a site over the tier's hard cap is refused (413
  `site_too_large`, with the server's reason).
* **deploy:** `deploy status` prints the site's address first, then the live version, when it went
  live, and the size against the plan ("80 MB of 50 MB plan"); when Cloud says the site is over
  plan it adds the date to upgrade before. `deploy rollback` prints the address as well as the
  version it went back to. Each line appears only when the server sends the field.

### Features

* **login:** `supatype login` signs in through the browser. It opens the accounts site (which the
  control plane names at `/api/v1/cli/login/config`, or `SUPATYPE_ACCOUNTS_URL`) and always prints the URL; after you approve, type the
  code the page shows into the terminal and the CLI stores the personal access token (`spt_...`)
  the control plane sealed to this CLI's key. `--name` names the token, `--no-browser` only prints
  the URL, and `--token <spt_...>` (or `SUPATYPE_ACCESS_TOKEN`) stores a token made in your account,
  for CI. A personal access token is never renewed through `/auth/refresh`, and a refusal of one
  says it was revoked or expired.

### Breaking Changes

* **login:** password login is gone. Sign-in on the platform now needs a Cloudflare Turnstile token a
  terminal cannot give, so `supatype login --email --password` failed with `Login failed (400)`.
  `--email`, `--password`, `SUPATYPE_EMAIL` and `SUPATYPE_PASSWORD` are no longer read. A session
  an older CLI stored keeps working until it expires.

### Features

* **functions:** `functions env list`, `set` and `unset` take `--function <name>` to work on one
  function's own values, which override a shared one. A linked self-hosted server serves them at
  `/admin/v1/functions/<name>/env`, Supatype Cloud at `/projects/<ref>/functions/<name>/env`, and a
  project that is not linked keeps them in `functions/.env.<name>.local`.

### Bug Fixes

* **push, generate:** the generated client registers array columns of exact values (`"bigint[]"`
  and `"numeric[]"`, from the array's element type, `NUMERIC(19,4)` included), and types them as
  the single values are: `bigint[]` for BIGINT elements and `string[]` for NUMERIC, DECIMAL and
  MONEY. They were `number[]`, which a double rounds. Run `supatype push` to regenerate.
* **deploy:** the build step puts the app directory's `node_modules/.bin`, and every one above it, on PATH,
  as `npm run` does, so the framework defaults (`vite build`, `astro build`, `next build`) and a bare
  `buildCommand` find their binary. They failed with "'vite' is not recognized" before. The
  `build.outputDirectory` doc now says it is relative to `build.directory` (`"dist"`, not `"web/dist"`).
* **dev (native):** a Valkey named in `SUPATYPE_VALKEY_ADDR` logs in with `SUPATYPE_VALKEY_PASSWORD` (and
  `SUPATYPE_VALKEY_USERNAME`), or with no password, never the keyspace's. `init` writes a keyspace password
  into every `.env`, and a Valkey with no password refused the server with WRONGPASS. A named Valkey that
  used `SUPATYPE_KEYSPACE_PASSWORD` as its password now needs it as `SUPATYPE_VALKEY_PASSWORD`.
* **push:** a refused push names one `supatype rename <from> <new name>` line for a dropped table or column
  with more than three possible new names. One table dropped beside eight added printed eight lines
  naming it eight ways.
* **dev, generate (Docker):** a project that names its engine image in `SUPATYPE_ENGINE_IMAGE` writes its
  types, seed builder and admin config with that image, the one it pushes with. The cached host engine
  wrote them, and when it was older than the image it refused a schema the image had just pushed, three
  times, while push still said "Schema pushed." The line the CLI writes from `versions.engine` does not
  count: the host engine at that pin already matches it.
* **dev (native):** dev warns, with Deno's own error, when Deno cannot start in the project folder. A
  `deno.lock` written by a newer Deno made the worker exit at once, and every function answered 502 with
  an empty body and nothing in dev's output.
* **self-host:** `compose restart functions-worker` says to run `compose up` when `SUPATYPE_FUNCTIONS_DB_URL`
  names `db` but db is not on the functions network yet. Only `up` recreates db onto it, and until
  then every function using `ctx.dbUrl` failed with `getaddrinfo ENOTFOUND db`.
* **self-host:** `compose restart <service>` refuses a stack that is not running and names `compose up`.
  It recreated the one service alone, with a database volume and networks for a stack that did not
  exist, so a folder sharing a stopped stack's name got a stray container holding its own mount.
* **push (native):** no Studio link after a push or `admin create-user` on a native project. Native dev
  runs no Studio, and the printed `/studio/` link answered 404.
* **dev (native):** functions get `ctx.dbUrl` only from `SUPATYPE_FUNCTIONS_DB_URL`, as on Docker. Native
  dev handed every function the auth service's admin `DATABASE_URL`, a connection that skips row rules
  and masking, and ignored `SUPATYPE_FUNCTIONS_DB_URL`.
* **self-host, dev:** the compose file passes `SUPATYPE_EXTERNAL_ANONYMOUS_USERS_ENABLED`, `REALTIME_CHANNELS`
  and `REALTIME_CHANNEL_RECHECK_S` from `.env`. The docs turn anonymous sign-in on and tune channel
  re-checks with them, and none reached a container, so `signInAnonymously()` stayed refused.
* **downloads:** a retried download says each failure in one sentence. The line read
  `...; try again.. Retrying in 1s...`, a doubled full stop after every CDN message.
* **storage:** a bucket rule that cannot be rendered on `storage.objects` (one naming a model
  column, `In`, `Exists`, `Matches`) is refused at push, naming the bucket and the operation. It
  used to become `FALSE` with nothing said, so a documented registered-only rule on a bucket denied
  everyone. `BucketOwner` on `create` does not bind the path: see the storage docs.
* **self-update, install, component downloads:** a stalled CDN no longer hangs the CLI. A request
  fails only when no bytes have arrived for 60 s (`SUPATYPE_FETCH_TIMEOUT_MS` sets the window), with
  no limit on total time, so a slow link still finishes. It is retried up to three times, an archive
  retry resumes with an HTTP Range request from the bytes already received (a 200 answer restarts
  from zero), checksums and signatures are checked on the complete file, and a failure names the URL
  and says to try again. Archives show `Downloading supatype 0.9.2: 18 / 46 MB` in place on a
  terminal, and a start and end line otherwise.
* **push, dev:** a model's `cache` block now switches the server cache on. The CLI wrote the allowlist
  only into an `.supatype/api-config.json` that nothing created, so it did nothing and said nothing.
  It now PATCHes `/admin/v1/config/rest` on the running stack (adding only newly declared tables) and
  falls back to creating the file from the server's default shape. The `cache_max_ttl is 0` note
  prints whenever a table declares a cache and the TTL is 0.
* **hooks:** the generated `hook()` and `hooks()` now pass the worker's function context through, so
  `ctx.serviceRoleKey`, `ctx.url`, `ctx.anonKey`, `ctx.dbUrl` and `ctx.env` are typed and present on
  every hook. A write a hook makes fires hooks again, bounded by the hook-depth header.
* **dev:** the functions watcher restarts the worker for a folder copied in or deleted (names with no
  extension were dropped), and reports "restarted" only once the worker answers through the gateway.
* **admin:** when it removes `SUPATYPE_ADMIN_PASSWORD` from `.env` it now prints a line saying so.
* **functions:** `npm:postgres` 3.4.6 and later failed in the functions worker with
  `Not implemented: LibuvStreamWrap.prototype.useUserBuffer`. The Deno pin moves from 2.2.0 to 2.9.8
  (worker image, the CLI's `releases/deno/VERSION`, the `init` template comment, the hook-adapter
  script and the example configs); Deno fixed the call in 2.8.0. The release mirror workflow must run
  for `v2.9.8` before the CLI can download it. `npm:postgres` (latest), `npm:postgres@3.4.5` and
  `npm:pg` all answered a query from a function on the new worker.
* **docs:** `ctx.dbUrl` no longer said to bypass row rules and field masking. They apply for the role the URL names, and only a superuser or `BYPASSRLS` role skips them. The `FunctionContext` JSDoc, the docs, the self-host example and the skill references now say so and say which database the URL ends in (`POSTGRES_DB`). Also documents `global()`, `meta.cacheStatus`, `pg_safeupdate`, presence echo, server logic in a Postgres function and a versions page, stamps every package changelog with the version it shipped in, and fails the release when one still says Unreleased.
* **functions:** `functions env unset` on a project that is not linked removes every line of
  `.env.local` whose name is the key, even one that breaks the secret name rule (`OLD-NAME=x`), and
  says how many it removed. It used to say the key was not set and leave the line.
* **dev:** on Linux the app URL (`http://localhost:18473/`) answered 502 for a Vite app. `supatype
  dev` started Vite on `127.0.0.1`, and Docker Engine on Linux reaches the host through the docker0
  bridge, not the loopback, so the gateway found nothing listening. On Linux Vite now listens on
  every interface (`--host 0.0.0.0`), so other machines on the network can reach the dev server, as
  they already reach Studio's. Docker Desktop on macOS and Windows forwards to the loopback, so
  nothing changes there.
* **dev, init:** `supatype dev` sets `SUPATYPE_DEV_APP_HOST` on the app it starts, to the address
  the app should listen on: `0.0.0.0` on Linux, `127.0.0.1` elsewhere. The `vite.config.ts` init
  writes reads it, so a start script dev cannot add `--host` to (one that needs a shell, such as
  `vite && ...`) reaches the gateway too. On Linux, when dev cannot set the address itself, the app
  pane says to point the dev server's host at `SUPATYPE_DEV_APP_HOST`.

## 0.9.2 (2026-11-12)

### Breaking Changes

* **storage:** the storage service's S3 settings have no defaults that point somewhere. With
  `STORAGE_BACKEND=s3` it used to fall back to `http://localhost:8333` and the SeaweedFS login
  published in this repository for any setting left out. It now needs `S3_REGION` for AWS or
  `S3_ENDPOINT` for another store, takes both keys or neither (neither uses the AWS SDK's own
  credentials), and refuses to start otherwise, saying which setting is missing. The self-host
  compose stack sets every one of them, so it is unaffected.
* **self-host:** the hidden `supatype self-host native` commands (`install-service`, `serve`,
  `reload`, `status`, `logs`, `backup`) are removed. They were undocumented and untested, and
  `serve` ran the server's built-in object store, which applies no storage read rules: anyone with
  the anon key could read a private bucket. The systemd units `install-service` wrote started no
  storage service either. Docker Compose (`supatype self-host compose`) is the self-host path; back
  up a Compose stack with `pg_dump` against `DATABASE_URL`.

### Features

* **storage:** single-bucket S3 mode, as Supabase Storage does with `GLOBAL_S3_BUCKET`. Set
  `S3_BUCKET` and every Supatype bucket is a key prefix inside that one S3 bucket. The service never
  creates an S3 bucket or puts a bucket policy, the S3 bucket stays private, and the keys need only
  read, write, list and delete on it. Without `S3_BUCKET`, each Supatype bucket still gets an S3
  bucket of its own, now named `S3_BUCKET_PREFIX` then the bucket's id. A bucket's `s3BucketPolicy`
  is never applied in single-bucket mode, since it would cover every bucket at once. The storage
  service refuses it with 400 on a bucket made or changed through its API.
* **self-host, dev, init:** `storage: { production: "s3" }` in supatype.config.ts (init writes it
  from its "Production storage?" answer) makes `self-host compose` run the storage service against
  your own S3 bucket, with no SeaweedFS in the stack. Native `dev` with `storage: { provider: "s3" }`
  runs the storage service against the bucket in `.env`, so access rules apply there too.
* **auth:** `auth.email.enabled: false` in supatype.config.ts turns email-and-password sign-up and
  sign-in off (with magic links and password recovery) on native dev, Docker dev and self-host; a
  `SUPATYPE_EXTERNAL_EMAIL_ENABLED` in `.env` wins. Studio's auth Configuration page names the key
  for it and for email confirmation.





### Bug Fixes

* **dev:** a project's own running database on the default port keeps it when `.env` names no port,
  instead of being moved to the next free port and saved there.
* **seed:** a plain `where` in `$if` takes bigints and compares decimal columns exactly, as an
  upsert's `where` does, and says plainly that a reference cannot be compared there.
* **seed:** `$if` takes `where: { name: "x" }`, each column equal to its value like an upsert's
  `where`, as well as `eq()` and the other predicates. The plain form failed with "not valid IR:
  missing field type" (#303).
* **seed:** array columns can be seeded. `tags: ["a", "b"]` and `tags: []` failed with "expression is
  of type text". Needs schema engine 0.10.1.
* **dev:** Ctrl+C while a Docker dev is still starting now says "Stopped during start.", takes the
  stack down and exits 130, as native dev does. It said "Shutting down…" and exited 0.
* **dev, functions serve:** stopping dev or `functions serve` now ends everything Supatype's
  processes started, including the Deno functions worker native dev's server runs and whatever
  Deno itself starts, on Ctrl+C, SIGTERM, a forced quit or a crash, so the next run no longer finds
  the functions port taken. Windows ends the whole process tree. Linux and macOS give each process a
  process group and end the group.
* **dev:** a Vite app started by `supatype dev` now listens on the address and port the app proxy forwards
  to (`--host 127.0.0.1 --port <upstream port> --strictPort`), and keeps its script's own flags. On Windows,
  Vite listened on [::1] while the proxy dialled 127.0.0.1, so the App URL answered 502 or showed another
  project's app. `init` now checks the Vite port is free on both loopbacks and offers the next free one.
* **dev:** before starting your app, `dev` now ends only a leftover process of this project's own. Another
  program on the app's port is left running, and dev says `port 5173 is used by another program (pid X)`
  instead of starting the app. Two projects on one port used to end each other's dev server every few
  seconds, which showed as the app exiting with code 1 and no error.
* **dev and every command that checks Docker:** a Docker that is running but slow to answer is now
  waited for, up to 60 seconds, with a "Waiting for Docker to answer" line, instead of being reported
  as not running after 10 seconds. `SUPATYPE_DOCKER_TIMEOUT` changes the wait. A Docker that refuses
  the connection or is paused still fails at once.
* **dev:** the "Services running" panel no longer prints the Postgres password or the full
  service_role key, so neither lands in CI logs. The database URL is masked as `status` masks it,
  and the key is shown as a fingerprint pointing at `SERVICE_ROLE_KEY` in `.env`. Native dev now
  fills a blank or missing `SERVICE_ROLE_KEY` in `.env` with the key the stack runs with, as Docker
  dev does, and never replaces one you set.
* **generate:** the client's types now include the columns the engine adds for `timestamps: true` and
  `softDelete: true` (`created_at`, `updated_at`, `deleted_at`), filled by the database and so
  optional on insert, so selecting `updated_at` no longer fails `tsc`. Hook row types include them too.
* **schema:** `WithPublishable<{ ... }>` now adds the nullable `published_at` column, as
  `{ ... } & Publishable` already did. The wrapper used to drop it, so the two spellings of one type
  built different tables. A `published_at` the model declares itself keeps its own shape.
* **client:** `single()` on a write no longer declares a `count` it never reads, so the client source
  compiles under `noUnusedLocals`. The package now checks that flag itself.
* **client:** `.range()` now sends `offset` and `limit` like supabase-js, so `.limit(n).range(a, b)` and
  `useQuery(..., { limit, offset })` no longer fail with 416, and a cached read of one page is no longer
  served for another page. Whichever of `limit()` and `range()` is called last sets the page size.
* **vue, svelte, solid:** query options can be a ref or getter (Vue), a store (Svelte) or an accessor
  (Solid), and the query runs again when they change. Before, sort, page and filter were read once.
* **react:** `useQuery` with an `offset` and no `limit` reads a page of 100 rows, as the Vue, Svelte
  and Solid queries do, instead of ignoring the offset.
* **push:** a push to the Docker stack whose step after the schema fails (starting the stack, waiting
  for the gateway, creating a bucket) now says the schema was applied but the push did not finish,
  prints no success line, and exits 1, as native and linked pushes do. It printed "Schema pushed."
  and exited 0, so pipelines passed with buckets missing (#301).
* **push:** a push with no `SUPATYPE_KONG_PORT` in `.env` no longer waits 120 seconds on the wrong
  port. It took the project's own running gateway on 18473 for another program's, moved to 18481
  where nothing listened, and silently skipped creating buckets.
* **schema:** a bucket's `s3BucketPolicy` that is not a JSON object is refused when the schema is
  read, naming the bucket. A push writes the bucket through the engine, so the storage service's own
  check never saw it and the bad policy was stored without being applied.
* **dev:** native dev no longer falls back to the server's built-in object store when the storage
  service does not start. That store applied no storage read rules, so any token, the anon key
  included, could read or sign any object in a private bucket. Storage is now off instead:
  `/storage/v1` answers 503 "storage service is not running", dev says why and how to fix it, and
  the stored files come back on the next start.
* **cli:** the npm package now installs on Node.js 18 and later, not only 22, and an older Node is
  told which version to install. 0.8.0 to 0.9.1 asked for Node 22, which the package never needed,
  so npm on Node 18 or 20 quietly installed 0.7.0 instead of the latest release.
* **self-host:** a self-hosted stack now sends a confirmation link with every new email sign-up
  unless `auth.email.enableConfirmations` is `false`; it used to confirm every sign-up at once, so
  anyone could sign up with an address they do not own. Local dev still confirms at once.
* **auth:** the CLI no longer writes `SUPATYPE_MAILER_AUTOCONFIRM` into `.env`, so a value you set
  there and restart with is kept, as the auth docs say; before, every start rewrote it from the
  config. The line an earlier CLI wrote is taken out once, with a message saying so, and `init`
  marks new projects so their own line is never taken out.
* **examples:** kitchen-sink, supabucks, framework-parity and expo-auth's web export run from a
  plain `vite build` / `expo export` again: the page loads `/supatype-env.js` and the client reads
  the anon key from it, so a build no longer shows a blank page after `dev` or `keys`, and never
  ships the local stack's key. Each example's `.gitignore` now ignores `.env.*.local`.
* **keys:** an anon key written with no API URL in `.env` goes to `.env.development.local`, not
  `.env`, so a plain production build no longer bakes the local stack's key.
* **realtime:** realtime no longer makes Postgres log six lines every 100 ms while nothing is
  changing. It reads the replication slot only once the WAL has moved past it, so an idle stack
  stopped writing about 0.8 GB of database log a day.
* **self-host:** every container in the self-host and Docker dev compose file now rotates its log
  (json-file, 10 MB x 5 files), so a Linux server's disk no longer fills with container logs. Set
  `SUPATYPE_LOG_MAX_SIZE` and `SUPATYPE_LOG_MAX_FILE` in `.env` to change the sizes.
* **gateway:** Docker dev and self-host now answer 400 to an API or Studio request whose path has an
  empty, `.` or `..` part (`%2E` too), as native does. Kong used to resolve these first, so `x/../a`
  wrote the storage object `a` and `/studio/../auth/v1/...` reached auth. Your app's own paths are
  not checked and reach it as before.
* **client:** `createClient` drops a trailing `/` from its URL, so `https://api.example.com/` no
  longer builds `//rest/v1/...`, which the gateway now refuses and native never routed.
* **storage:** a private bucket no longer tells a caller its read rule refuses which file names
  exist: download, authenticated download and signing answer 403 for a missing name exactly as for
  one that exists, where they used to answer 404 "Object not found" for a missing name. A caller the
  rule lets read the name still gets 404 for one that is not there.
* **init, generate:** the Next.js `/supatype-env.js` route works on a new create-next-app. Next 16
  turns on `cacheComponents`, which refuses the route's `export const dynamic` with a 500; the route
  is now only `export { GET } from "@supatype/ssr/next"`, and `GET` reads the request, which keeps it
  rendered per request (not prerendered with the build machine's values) on Next 14, 15 and 16.
  `supatype generate`, which `prepare` runs on install, replaces a route 0.9.1 wrote while it is
  unchanged, warns about a changed one that still has the line, and warns when the installed
  `@supatype/ssr` is older than 0.9.2. The docs' server helper awaits `connection()`, so Next 16 no
  longer logs a `Date.now()` prerender error, and says where to put it with or without `src/`.
* **realtime:** `channel(name).on("postgres_changes", { table })` and `useSubscription` now watch
  the `public` schema when no `schema` is given, as the docs say. A channel name with a colon, such
  as `post:42`, was read as `schema:table` even when the listener named its table, so the
  subscription reported SUBSCRIBED and delivered nothing. The realtime server reads a subscribe
  message the same way. The name is still read as `schema:table` when no table is given.
* **react:** `useQuery`'s `refetch`, `useAuth`'s sign-in and sign-out methods, and
  `usePasswordRecovery`'s `finish` now keep the same identity across renders, so an effect can list
  them as dependencies. A new function on every render made `useEffect(() => refetch(), [refetch])`
  loop, sending thousands of requests a second and ending in "Maximum update depth exceeded".
* **init, dev:** `supatype dev` no longer starts itself as the app. In 0.9.1, `init` with "Local dev
  server" and the script prompt left at its default wrote `app.start: "dev"`, and in a new folder
  `dev` is init's own `supatype dev`, so dev ran a second copy in its app pane that failed and was
  restarted for ever. `init` now asks about Vite first: a Vite app runs the `vite` script at Vite's
  URL, with nothing more to ask. Without Vite it offers the project's own `dev` or `start`, never one
  that runs `supatype dev`, and refuses any script that runs it. `dev` refuses such a script too, saying to
  set `app.start`, so a project 0.9.1 made needs only that one edit. A `supatype dev` reached some
  other way (`npm run supatype:dev`, `concurrently`) stops at once with the same advice, and the app
  pane leaves it stopped.
* **dev:** a service that keeps crashing as it starts is no longer restarted every 30 seconds for
  ever. After 5 crashes in a row, each within 5 seconds of its start, dev says so once and retries
  less often, the wait doubling past 30 seconds, so a fix to what it needs is still picked up. Once
  the wait would reach 5 minutes, about 8 minutes in, dev leaves it stopped and says to fix the
  error and restart `supatype dev`. This covers the app, Studio, and on a native project the server,
  PostgREST, realtime and storage. Realtime stopped this way is switched off at the gateway, as it
  already was after a clean exit. A run that lasts longer starts the count over, and the wait
  before the next restart goes back to 1 second instead of staying at the longest it reached.

## 0.9.1 (2026-11-09)

### Breaking Changes

* **push, diff, seed and every command that reaches the local stack:** these commands no longer
  start the local stack. On a Docker project with the stack stopped, `push`, `diff`, `adopt`,
  `doctor`, `seed`, `migrate`, `migrations list`, `rollback`, `reset`, `introspect`, `pull` and
  `admin` refuse before doing anything: "The local stack isn't running. Start it with
  `supatype dev`, or `supatype self-host compose up -d` on a server, then run `supatype push`
  again." (naming the command run). `seed` exits 2, the others 1. `push` used to start Postgres,
  apply, then start the rest of the stack, and `diff` started Postgres and stopped it again. A
  linked project, `--connection`, `connection` in the config and an external database are reached
  as before, and a running stack behaves as before.
* **cache, functions:** `cache rest list`, `get`, `delete` and `flush`, and a local `functions invoke`
  that no `functions serve` answers, refuse on a Docker project whose local stack is not running,
  with the same message as `push` and the other commands that need the stack, naming the command
  run, and exit 1. They reached the stopped stack's API and failed with `Cannot reach` or a
  missing `SERVICE_ROLE_KEY`. An API address named by `SUPATYPE_URL` or `SUPATYPE_API_URL` in
  `.env`, a linked project's `functions invoke`, and a native project are unaffected.
* **client:** `SupatypeError` is a class, and the one error type every `{ data, error }` result
  carries, so `error instanceof Error` holds and `String(error)` reads the message instead of
  `[object Object]`. The class the SDK throws, which was called `SupatypeError`, is now
  `SupatypeCodedError` (still with a required `code` and a `helpUrl`), and its `statusCode` is
  `status`. `PostgrestError`'s `details` and `hint` are absent rather than `null` when the server
  gave none. The full entry is in the `@supatype/client` changelog.

**How to move from 0.9.0.** Two changes need action.

The error class (`@supatype/client`). Code that catches the SDK's thrown errors by class, builds
one, or reads `statusCode`, renames the class and the field. Code that only reads a result's
`error.message`, `code`, `status`, `field`, `hint` or `details` needs no change. A test comparing a
result's error with `toEqual` against a plain object compares `{ ...error }` instead, and a check
for `details === null` or `hint === null` checks for `undefined`.

```ts
// 0.9.0
import { SupatypeError } from "@supatype/client"

function report(e: unknown): void {
  if (e instanceof SupatypeError) console.error(e.code, e.statusCode, e.helpUrl)
}

// 0.9.1
import { SupatypeCodedError } from "@supatype/client"

function report(e: unknown): void {
  if (e instanceof SupatypeCodedError) console.error(e.code, e.status, e.helpUrl)
}
```

`instanceof SupatypeError` now holds for every error the SDK throws and every result's error, so
use `SupatypeCodedError` when the code relies on `code` always being there or on `helpUrl`.

The local stack. `push`, `diff`, `seed` and the other commands above no longer start a stopped
stack. Start it first: `supatype dev` on a development machine (in another terminal, or before the
command), or `supatype self-host compose up -d` on a server. A CI job that ran `supatype push`,
`diff` or `seed` against a fresh runner brings the stack up as its own step before them, and checks
`seed`'s exit code 2 as well as 1. A job that reaches a linked project, passes `--connection`, or
sets `connection` in the config is unaffected.

### Features

* **auth:** SAML single sign-on can be turned on from the config: `auth: { sso: { saml: { enabled: true } } }`,
  with optional `allowEncryptedAssertions`, `relayStateValidity` (seconds), `rateLimitAssertion`
  (assertions per 5 minutes) and `externalUrl`. `dev`, native `dev` and `self-host compose` pass the
  `SUPATYPE_SAML_*` settings to the auth server, a `.env` value winning over each, and nothing while
  SAML is off. The service provider's signing key is generated into `.env` as
  `SUPATYPE_SAML_PRIVATE_KEY` (RSA 2048) the first time SAML is on and never replaced, since a new
  key breaks every identity provider that trusts the old certificate. The compose file requires it
  from `.env` and never holds it. A key written into the config is refused.
* **sso:** `supatype sso add <name>`, `list`, `show`, `update` and `remove` register SAML identity
  providers (metadata URL or file, email domains, attribute mapping, NameID format) through the auth
  server's admin API, on the local stack or a linked self-hosted deployment. A provider is addressed
  by its name, stored as `resource_id`, and `update` changes it in place: deleting and adding a
  provider again would leave every user who signed in through it without a way back in. `update`
  keeps the NameID format unless told to change it. `add` warns when SAML is off.
* **sso:** `supatype sso info` prints the values an identity provider asks for: entity ID and
  metadata URL, ACS URL, NameID formats, the `subject-id` attribute preferred to the NameID, and a
  link to download the metadata XML.
* **sso:** `supatype sso rotate-key` writes `SUPATYPE_SAML_NEXT_PRIVATE_KEY` into `.env`, which the
  server publishes beside the current key while identity providers take the new certificate;
  `supatype sso rotate-key --promote` then makes it the current key, after saying what stops working
  for an identity provider that has not updated. For a linked deployment it prints the steps to take
  on the server.
* **sso:** `supatype sso verify-domain <name> <domain>` proves the project owns one of a provider's
  domains: it prints the DNS TXT record to add (`_supatype-challenge.<domain>` and its token), asks
  the auth server to check it, and says whether the domain is verified or what DNS answered instead,
  exiting 1 until it is. Running it again checks again. `sso show` and `sso list` mark each domain
  verified or not. On a dev stack a domain ending in `.supatype.test` counts as verified with no DNS
  lookup.
* **self-host:** `supatype self-host compose up -d` creates the storage buckets the schema declares
  and the first admin user once the stack answers, as `supatype dev` and a push to a running stack
  do. A push no longer starts a stopped stack, so nothing else would have made them. A failure there
  is a warning: the stack is up.
* **init:** a static app's `index.html` (and the page Vite builds it from) loads
  `<script src="/supatype-env.js" vite-ignore></script>` in its head, so the built site takes the address and
  anon key of whichever deployment serves it. Only where the committed config serves the app's
  files; a proxied app's page is left as it was.
* **init:** in a Next.js App Router app, init writes `app/supatype-env.js/route.ts` (or under
  `src/app`, and `route.js` without a `tsconfig.json`), which serves `/supatype-env.js` from
  `@supatype/ssr/next` with the running server's `SUPATYPE_URL` and `SUPATYPE_ANON_KEY`, adds
  `@supatype/ssr` to the app's dependencies, and loads the script first in the root layout's
  `<body>` with `next/script`'s `beforeInteractive`. One `next build` then runs against any
  deployment. A route or layout that already has it is left alone; a layout init cannot edit
  safely (no single `<body>`, or a `Script` that is not `next/script`) is left as it is, and the two
  lines to add are printed. A Pages Router app gets nothing written and the steps printed. A static
  export (`output: "export"` in `next.config`, read as text) gets neither the route nor the script,
  since `next build` cannot export a dynamic route; init says to build it with
  `supatype build -- next build`, or to let Supatype hosting serve it.
* **dev, init, keys:** a local stack's values in `.env.development.local` now include
  `SUPATYPE_URL` and `SUPATYPE_ANON_KEY` beside the frontend copies, so a Next.js app's
  `/supatype-env.js` route and its server client find them in `next dev` instead of refusing with 503.
  A deployment's values in `.env` still get only the frontend names. The CLI never loads
  `.env.development.local` into its own environment, so `supatype build` does not take these as
  values the host set.
* **client:** the generated client takes `url` and `anonKey` as `string | undefined` and, for one
  missing, reads the page's `window.__SUPATYPE_ENV__` at its first request; with neither, that
  request throws naming the variables to set, `supatype build` and the Next.js route, instead of
  sending requests the gateway refuses. Creating the client never throws, so `next build` can
  prerender a page that creates one at module scope.
* **diff:** every `supatype diff` ends with what `anon` (signed out) and `authenticated` (signed
  in) may do on each model's table once the push applies, one line per table (`question   read`,
  `profile    none`). A line the push changes shows what it is now as well
  (`question   none -> read`). The engine grants `anon` a privilege only where it can prove the rule
  needs no login, so a rule meant to be public that leaves signed-out callers with `401 42501` is
  seen before the push (issue 16). Printed also when there are no changes; an engine older than the
  summary prints no block. Many-to-many junction tables are listed too, as `post_tags (link)`, and
  a link whose end reads it through its own read rule says what it denies and why
  (`none   (read denied: an end's read rule reads this link table)`).
* **push:** prints the same access block before it applies or asks to confirm, in a terminal and
  with `--yes` alike.
* **dev:** after a push applies, prints the access lines it changed (`question   none -> read`),
  and nothing when no line changed.
* **build:** `supatype build [--env <name>] [--allow-local] [-- <command...>]` runs the app's
  production build (the package.json `build` script through the project's package manager, or the
  command after `--`) with the deployment's API URL and anon key under every front-end name
  (`VITE_`, `PUBLIC_`, `NEXT_PUBLIC_`, `EXPO_PUBLIC_`). Each value comes from the first of: the
  environment (any of those names, or `SUPATYPE_URL` / `SUPATYPE_ANON_KEY`), so a host's own
  settings win; for the anon key alone, the `/supatype-env.json` of the server the environment's
  URL names, for CI that sets only the URL; the linked environment (Supatype Cloud's keys route, or
  a self-hosted server's `/supatype-env.json`); a `.env` recording a deployment
  (`PUBLIC_SUPATYPE_URL` or `API_EXTERNAL_URL`, and `ANON_KEY`). A server's address is fetched over
  HTTPS only, unless it is local. A 404 there is reported as the address switched off
  (`server.public_env: false`), and a 503 as a server not set up to publish its anon key, quoting
  its reason on one line with anything shaped like a JWT withheld. An anon key from the link, a server or `.env` goes into the build
  only when it is for the same deployment as the URL (compared by scheme, host and port, ignoring a
  trailing slash and `/auth/v1`); otherwise the refusal says whose it is. The build does not start when either is missing, or when the address is local
  unless `--allow-local` is passed, and the refusal lists every source it tried. Nothing is written
  to a file, the service role key is never given to the build, and the exit code is the build's
  own. A bare `supatype build` run from inside one (a package.json `"build": "supatype build"`) is
  refused rather than running the build script again without end; a command after `--` still runs.
* **keys:** `supatype keys --print frontend [--env <name>] [--allow-local]` prints those same
  front-end names and values as `NAME=value` lines, and nothing else on stdout, for a host's
  settings or `$GITHUB_ENV`. Bare `--print` still prints the key pair. An unknown target is refused,
  listing the valid ones, and `--env` or `--allow-local` without `--print frontend` is refused.
  `keys --help` states the `--exp-years` default once.
* **config:** `server.public_env: false` renders `SUPATYPE_PUBLIC_ENV=false` into the server (self-host
  and dev compose, and native dev), turning off its `/supatype-env.json` and `/supatype-env.js` for
  an API-only project. Absent, the server's default (on) applies. A value that is not a boolean is
  refused.
* **init:** the "When you're ready to deploy" steps build the app with `supatype build --env
  production` once the deployment is linked, for Supatype Cloud and self-host.

### Bug Fixes

* **dev:** a save made by writing another file and renaming it over the schema is pushed. `sed -i`
  saves were always missed on Linux, and an editor's safe write or a script's `mv` about one time in
  three: the event named only the other file, which the watch ignored, so the database kept the old
  schema and nothing said so. Any event in the schema folder now leads to a check of the schema
  itself.
* **init, self-host compose, dev:** every project gets its own object-store login, generated into
  `.env` as `SUPATYPE_OBJECT_STORE_ACCESS_KEY` and `SUPATYPE_OBJECT_STORE_SECRET_KEY`, and the compose
  file reads it from there. Every stack shared the published pair `supatype` / `supatype-secret`,
  which opens every file in every bucket past the bucket rules to anything that can reach port 8333.
  A project still on that pair gets a new one on its next `dev` or `self-host compose up`; stored
  files are kept.
* **self-host compose up and restart:** the mailer settings come from the committed config. `dev`
  wrote them into `.env` from the config with `supatype.local.config.ts` over it, so production
  started with dev's mail catcher as its SMTP host, and with dev's last autoconfirm after the config
  turned email confirmations on. Values the CLI writes from the config are marked as its own and taken
  out when the config stops giving them; a value written by hand is left.
* **init:** choosing SMTP asks for the host and port. `dev` and `self-host compose up` warn when the
  provider is SMTP and no host is set, which made the server drop every email without a word.
* **functions new, functions env set:** `functions env set` in a project with no `functions/` folder
  creates it, where it said "Setting FOO" and then failed with ENOENT. `init`, `functions new` and
  `env set` create `functions/.env.local` the same way.
* **status:** on the local stack, the stack's services are listed after its functions, and `_shared`
  is no longer listed as a function. The database line is the address a program on this machine
  connects to, with the password shown as `***`, as `seed --status` shows it.
* **self-host compose up, every command in a terminal:** docker's output no longer goes straight to
  the terminal while a command's screen is up. It landed in the screen being redrawn, and the notices
  above it came out twice. It is kept and shown when docker fails, and what docker prints as its
  answer, `ps`'s table say, goes into the command's log.
* **push, every command in a terminal:** a spinner's line stays above the lines its work logs.
  `push` printed "Schema pushed." above "Applying schema via Docker Compose".
* **init:** the closing list of the secrets it generated names the object store's login.
* **login:** the saved Cloud session is created readable by its owner alone (600). It holds the
  session's tokens. A project's `.env` is not: the stack's containers read it as another user, and an
  owner-only `.env` stopped the server starting on a Linux host.
* **migrations list:** a push by an OS user with no git name says "(unverified)" once. The recorded
  author now reads `nic (OS user)`, and the list adds whether it was verified.
* **every command in a terminal:** what a command logged stays on screen when it ends, once. The
  command's chrome was cleared at the end and a short report went with it: `seed --status` showed
  nothing in a terminal, only when piped. The last frame is now just the logged lines, and it is left
  on screen.
* **every command in a terminal:** a command that fails and exits shows why. `types check` in a
  project with no `tsconfig.json` printed its banner and exited 1 with no message, because the
  process ended before the message was drawn.
* **every text prompt:** a pasted line that ends in a line break is submitted, where the break was
  kept in the answer and drawn raw over the prompt's border. Backspaces sent in one burst erase.
* **reset:** drops the managed tables, applies the schema to the empty tables and runs the seeds
  again, which `--no-seed` skips. It printed "Reset complete." and changed nothing: it pushed the
  schema the database already had. Sign-ins, stored files, Studio members and SSO providers are kept;
  `dev --reset-db` still wipes the whole database.
* **migrate, reset, rollback, migrations list, rename --prune, pull, deploy --local:** on the local
  stack's own database these run the project's engine image, as `push`, `diff` and `seed` do. They
  ran the engine binary cached on this machine, so with an engine image chosen, `migrate` wrote SQL
  from the released engine that `push` no longer ran. A `--connection` to another database still
  runs the binary here.
* **seed:** `supatype seed` and `npm run seed` work from the standalone binary on Windows. Every
  seed file failed with "Cannot find module 'B:\~BUN\root\seed-ir.js'": the seed ran from a temp
  file that could not import the CLI's own modules out of the binary. The binary now collects a
  seed by running itself, as it already does to read the config. It also resolves packages from the
  project's node_modules, which it could not do at all, so a seed builder's `@supatype/cli/seed`
  import is found.
* **init:** a Kong port typed that another running Supatype stack holds gets one reason at every
  prompt, "Port N is in use by another Supatype stack configured with it.". The first prompt said
  it was configured for another stack and the next said it was in use on this machine.
* **envs:** `envs list` says when the default environment is not linked, and how to link it:
  "Default: production (from supatype.config.ts environments, not linked: run supatype link --env
  production)". No environment was starred and nothing said why.
* **sso:** `supatype sso info` prints the signing certificate from the server's own metadata. It
  said "it lists no certificate" because it only read a `<X509Certificate>` with nothing after the
  name, and the server writes `<X509Certificate xmlns="...">`.
* **init:** the reasons around the Kong port prompt can be read. A port typed that is in use is
  asked for again with the reason above the question, and a port only a stopped Supatype stack is
  configured with is taken only after a yes to "Use it anyway?". Both were logged between prompts,
  and the next prompt's redraw wiped them before anyone could read them.
* **self-host:** `supatype self-host compose up` checks the ports the stack publishes before it
  starts anything, and names the port, the service and how to see what holds it. Docker used to fail
  on the port after starting some containers. A stack whose gateway never answers is now reported as
  "started but is not serving", with exit 1; it said "The stack is up" and exited 0.
* **envs:** `supatype envs list` names the default commands actually use, and says when it comes
  from `environments` in supatype.config.ts, which wins over `envs use`. `envs use` says so too when
  the config names another environment, rather than "Default environment set". A command refused for
  an environment that is not linked says when the config named it.
* **pull:** `supatype pull` no longer hangs at "Introspecting database...". The engine reads its
  input from stdin when it is not given an input file, `introspect` is given none, and the CLI left
  the engine's stdin open with nothing written to it. Every program the CLI runs for its output,
  the host engine and each `docker` call (so the engine run by `compose run`), now gets a closed
  stdin after any input it is sent.
* **adopt, doctor, pull and every command that reaches the local stack's database:** on a running
  stack whose `db` container was stopped on its own, these refuse with the "local stack isn't
  running" message, as `diff` and `push` do, and leave it stopped. `adopt` and `doctor` ran the
  engine with `docker compose run`, which started `db` as its dependency, so `adopt` answered
  "Nothing to adopt" with the database running again; `pull` went on to the stopped database and
  printed nothing.
* **db check:** `supatype db check` in a project reads DATABASE_URL from the project's `.env`, as
  every other command does; with only `.env` naming the database it said "No connection". It is for
  a Postgres the project does not run, so a stopped local stack is no reason to refuse it. A refused
  connection names the address it tried, never the password, and says to check that the database
  is running and that the source of the URL names the right host and port; it printed only
  `connect ECONNREFUSED 127.0.0.1:54329`. The `push` check of a database Supatype does not run,
  and `doctor`'s after-hooks check, say it the same way.
* **dev:** on Windows, `supatype dev` no longer stops itself two seconds after starting in a shell
  whose own parent had already exited (a window opened by `Start-Process`, by `start` from a script,
  or by a terminal launcher that exits). It watches the shell's parent too, and counted one that was
  gone from the start as the process that started dev exiting. Only an ancestor alive when dev
  started counts now, so dev still stops when the script or agent that started it is killed.
* **dev:** the dashboard's `supatype` pane shows what a save did, as `dev --stream` prints it: the
  change detected, applied or failed (with its hints), the access lines the save changed, and the
  generated files written. It stayed at "Services running." through every save: the renderer took
  the console over once the dashboard was drawn, and the pane's filter dropped the access lines
  besides.
* **dev, push:** a stack service that exits while the CLI waits for the API gateway stops the wait.
  With the server container exited on a fatal config error, `supatype dev` sat at `Waiting for API
  gateway...` for 120 s, failed naming the gateway's health, and then removed the containers, so
  the server's log was gone. The wait now watches `db`, `kong`, `server`, `realtime` and `storage`:
  once one has exited it says which, with its exit code, and prints its last 30 log lines with the
  project's secrets from `.env` and any connection string's password replaced by `***`, before the
  stack is taken down. Either failure now ends dev's dashboard before printing, so what it prints
  reaches the terminal.
* **init:** the admin email must be one address (an `@`, no spaces), and no answer init asks for,
  typed or given as `--admin-email` or `--admin-password`, may hold a line break or other control
  character. A pasted email with carriage returns in it went into `.env` as it was, so the server
  read each piece as a line of its own, refused to start, and printed the lines that followed in its
  log, the admin password among them. Init now refuses it before writing any file.
* **env files:** no command writes a value with a line break or other control character into `.env`,
  `.env.development.local` or the functions' `.env.local`. It is refused, naming the key and the file
  and never the value, and the file is left as it was.
* **init:** the runtime env script init puts in `index.html` carries `vite-ignore`, so `vite build`
  no longer warns, on every build, `<script src="/supatype-env.js"> in "/index.html" can't be
  bundled without type="module" attribute`. Vite leaves the tag in the built page, without the
  attribute, and it still runs before the app's own script. A page init wrote before keeps its tag
  and its warning until `vite-ignore` is added by hand.
* **build:** a server that answers 404 at `/supatype-env.json` is reported as having
  `server.public_env` set to false or running a release too old to serve it, in place of "or is
  older than the address".
* **dev, push, self-host:** a project that does not pin its own versions now runs schema-engine
  v0.9.0 and server v2.3.0. The 0.9.0 CLI shipped still pinned to engine v0.8.0 and server v2.2.2,
  so it missed four fixes those releases carry. An access rule built on
  `In<"col", Rows<"table", "id", Where>>` with a login-free `Where` now grants `anon` the privilege
  its policy needs, where an anonymous read or insert answered `401 42501 permission denied`.
  `Default<JSON<string[]>, "[]">` now gives the column its default, where it created `jsonb NOT
  NULL` with none and an insert that left it out failed with `23502`. A missing file with an
  extension, such as `/assets/missing-abc.js`, answers `404`, not the app's `index.html` with
  `200 text/html`. A signup with a password but no email or phone answers `400 validation_failed`,
  not `anonymous_provider_disabled`, and never creates an anonymous user that drops the password.
  The next push on an existing project adds the missing grants and defaults.
* **dev, init, keys:** the front end's copies of the API address and the anon key
  (`VITE_SUPATYPE_URL`, `VITE_SUPATYPE_ANON_KEY` and their `PUBLIC_`, `NEXT_PUBLIC_` and
  `EXPO_PUBLIC_` twins) for a local stack are written to `.env.development.local`, not `.env` or
  `.env.local`, and removed from those two files. A production build read the local stack's
  `http://localhost:<port>` address and key from `.env` and shipped them. A production build now
  reads no anon key unless one is set for it: `supatype keys` writes the copies to `.env` only when
  `.env` records a non-local `PUBLIC_SUPATYPE_URL` or `API_EXTERNAL_URL`, and `self-host compose
  up` writes only `ANON_KEY` and `SERVICE_ROLE_KEY`. Shipped in 0.9.0 without an entry here.
* **init:** the `.gitignore` init writes no longer ignores `src/lib/supatype.ts` or
  `src/types/supatype.d.ts`. Nothing has generated either path for some time, and apps write their
  own client to `src/lib/supatype.ts`, so a commit left the client out without a word and a fresh
  clone did not build. A project made by an earlier init still has the two lines under
  `# Generated by supatype push (legacy paths...)`; delete them and `git add` the client.
* **diff:** `supatype diff` and `supatype push` against a local stack that is not running say
  `Could not connect to http://localhost:<port>/platform/v1/...: connection refused. The local stack
  is not running: start it with supatype dev, then run this again.` The compiled CLI said only
  `Unable to connect. Is the computer able to access the url?` and the npm one `fetch failed`,
  naming neither the address nor the fix. A linked server that refuses the connection is named the
  same way, without the `supatype dev` advice. `supatype functions invoke` says `Cannot reach <url>`
  under the compiled CLI too; it printed Bun's words instead.
* **dev:** stopping `supatype dev` no longer says `Docker is installed but the daemon is not
  running` while Docker is up. The shutdown's `docker compose down` first asked the daemon whether
  it was running, giving `docker info` 15 s; a Docker busy enough to be slower than that was
  reported as stopped, and dev exited before `down` ran, leaving the exit hook's fallback to stop
  the stack. Stopping a stack that was just running no longer asks: `down` runs at once, and says
  so itself if Docker really is gone.
* **diff, push, dev, self-host:** a Docker that is slow to answer is no longer reported as not
  running. `supatype diff`, straight after one that failed on a port clash, said `Docker is
  installed but the daemon is not running` with `Docker did not answer within 15s`, while `docker
  info` answered in under a second. A check that times out is now asked once more, and if Docker is
  still silent the CLI says `Docker did not answer in time` and that it may be busy. "Not running"
  is said only when the docker CLI reports it cannot connect; a paused Docker Desktop is called
  paused, and any other `docker info` failure is shown as Docker printed it.
* **dev:** a proxy app whose start script is `vite` starts again. The compiled program ran
  `vite.js` with itself rather than Node, so the app task exited with `error: unknown command
  '<app>/node_modules/vite/bin/vite.js'`, was restarted for the rest of the session, and every app
  route answered 502. `vite.js` for the app and for `overrides.studio`, and a `.js` entry named by
  `overrides.realtime` or `overrides.storage`, now run with the `node` on PATH; with none there,
  dev stops and says Node.js is needed. The dev log names the program it runs, where it used to
  say `node vite.js` whatever ran (#28).
* **generate:** a `JSON<T>` column is typed as its `T` again in the generated types, augmentation
  and client, as it was in 0.8.0. Since 0.9.0, npm runs the compiled CLI, which carried none of
  TypeScript's lib files, so the schema reader knew no `Array` or `Record`: `JSON<string[]>` was
  written as `{}` and `JSON<Record<string, number>>` as `Json`. The CLI now carries those files
  (#27).
* **dev:** the dashboard's `app` pane shows the proxy app's output whole. A line that reached the
  CLI in two reads was shown as two lines, a CRLF line kept its carriage return, and a line printed
  twice in a row was dropped the second time, so repeated request errors showed once. An app that
  crashed on every start showed its error after the first crash only, followed by nothing but
  `process exited ... restarting` lines: each restart's identical error was taken for a repeat of
  the run before. The same applies to Studio, realtime and the other processes dev runs, and to
  `--stream`, where each line is written once.

  Freeing the proxy app's port no longer freezes the dashboard. The port scan ran synchronously
  before the app's first start and before every restart, and on Windows it took over ten seconds,
  during which no process's output appeared. It now runs in the background, and the app is still
  spawned only once the stale listener is killed. The scan also matches only a listener on exactly
  the app's port: on Windows it also killed listeners on longer ports that started with the same
  digits (5285 matched 52851), and on macOS and Linux it killed every process connected to the
  port, a browser on the dev server included.
* **deploy:** the app's build is given the deployment's anon key, through the resolver `supatype
  build` uses. It got the URL copies only, and those from the control plane's address rather than
  the project's, so a deployed app rendered a blank page. A deploy whose build would get no URL or
  anon key now stops before building, listing what it tried (`--allow-local` takes a local
  address). The install and build steps run through cmd.exe on Windows, where `npm` and `pnpm` could
  not be started without it.
* **init, dev:** Windows no longer asks to let `supatype` through its firewall. Checking whether a
  port was free bound it on every address (`0.0.0.0`), which Windows treats as a program wanting
  network access, and it remembers the answer per program file, so it asked again after every CLI
  upgrade. The check now binds loopback only and connects to the port, which still finds a
  listener on every address, the kind Docker Compose publishes.
* **npm, install:** the compiled `supatype` program no longer reads `.env`, `.env.local`,
  `.env.development.local` or `bunfig.toml` from the directory it runs in. It loaded the project's
  files into its own environment, which the CLI under Node never did, so the project's
  `SERVICE_ROLE_KEY` sent `diff` and `push` to a local stack's API instead of its database, and a
  `bunfig.toml` `preload` ran its code inside the CLI. The CLI reads the files it needs itself.
* **dev:** saving the schema no longer freezes the dev dashboard while the push runs. The engine's
  push, its `parse` and `admin` runs, the compose engine run on a docker project, and the two `psql`
  calls a docker push makes after it (the `auth.users` grant and reading the field-masking tier)
  were all synchronous, so for as long as a push took no process's output appeared and the
  dashboard did not redraw. They now run in the background, and so does asking git who is
  pushing. Native dev also pushes one save at a time, as docker dev already did: a save made during
  a push is pushed once that push is done. Every command that runs the engine runs it the same
  way, with the same results and errors.
* **push:** a Docker push that applied the schema exits 0 when a step after it fails on the running
  stack (its `up -d`, the gateway wait, the buckets or the first admin), warning `The schema was
  applied, but a step after it failed` with the reason. A start that failed on a port another
  program held made push exit 1 with the schema in.
* **push, diff, adopt, pull:** on a running stack these no longer run `docker compose up -d db`
  before they reach its database. Every layout already publishes Postgres on the port the host
  engine connects to, so the call had nothing to start, and could recreate the database container
  when its definition had changed; with `overrides.engine` on a dev stack it could also move the dev
  database port under a running database first. A running stack whose `db`
  container has stopped is now refused with the "local stack isn't running" message rather than
  having its database started.

## 0.9.0 (2026-11-04)

### Breaking Changes

* **hooks:** `AfterDeleteContext` has no `filter`. After-hooks are fed from the database's change log,
  which records the rows a write changed rather than the request that changed them, so there is no
  filter to give. `ctx.old` replaces it: the deleted rows themselves, as they were. A handler reading
  `ctx.filter` in an `afterDelete` no longer compiles; read `ctx.old` instead.

### Features

* **push:** `--run-hooks` fires after-hooks for the rows a push's own data migrations rewrite (column
  conversions, block moves, kind changes). Without it they are skipped, as seeds are. Against an
  engine whose capabilities do not list `run_hooks`, the push stops before anything is sent.

### Bug Fixes

* **npm:** the CLI works in an app that installs React 19. npm hoisted the CLI's `ink` into the
  app's `node_modules`, where it loaded the app's React rather than the CLI's own React 18, and
  every command failed with `Cannot read properties of undefined (reading 'ReactCurrentOwner')`.
  So did `npm install`, through the scaffold's `prepare: supatype generate`. Installed from npm,
  `supatype` now runs the same signed program the curl and Homebrew installs run, which carries its
  own copy of everything it uses. The first run of each version downloads it from
  releases.supatype.com into `~/.supatype/cache/cli/<version>/`, checked against the release's
  signed checksums; set `SUPATYPE_CDN_BASE` to use a mirror. The package no longer installs `ink`,
  `react`, `commander`, `ts-morph`, `tsx` or `bcryptjs` into the app. Linux, macOS (x64, arm64)
  and Windows x64 are supported; anything else is refused with the list.
* **self-update:** run by the npm package, `self-update` says to update with npm instead of
  replacing the program the package starts.
* **cache:** upgrading an npm install leaves the previous version's program in the cache, since
  another project may still use it. Once those take more than 250 MB the CLI says so when it
  starts, at most once a day, and `supatype cache clean` (or `cache clean cli`) removes them,
  never the running version.
* **init:** new projects no longer install `tsx`. The CLI runs the project's TypeScript itself.
* **init:** a project installs for production. Its `prepare` ran `supatype generate`, which npm
  runs on `npm ci --omit=dev` too, where the CLI (a development dependency) is not installed, so
  every production install failed with `supatype: not found`. `prepare` is now
  `supatype-prepare`, a command `@supatype/client` installs, which runs `generate` only where the
  CLI is installed, as Prisma's client does with the Prisma CLI. A failing `generate` still fails
  the install. Existing projects `init` is merged into get the same script, and their
  `@supatype/client` is moved into `dependencies` and raised to a release that has the command.
  `init` never picks a client older than itself, and replaces the `prepare` earlier releases
  wrote. A project made before this release keeps that `prepare` until then: set it to
  `supatype-prepare`, and upgrade `@supatype/client` to this release, the first with that command,
  listed in `dependencies`.
* **dev:** a Ctrl+C sent to the npm package's process alone, as an IDE's stop button sends it, stops
  dev on Linux and macOS, where the starter passes every stop signal on. dev counts the same signal
  twice within half a second as one press, since a Ctrl+C typed in the terminal reaches it both
  from the terminal and from the starter; pressing again to force quit still does.
* **dev:** one Ctrl+C stops `supatype dev`. Ink took the first one itself and closed the dashboard
  and nothing else, so dev went on running with no screen until a second Ctrl+C.
* **dev:** the dashboard names what it is waiting on, with a spinner: starting Postgres, applying
  the schema, starting the services (the first start downloads their images), waiting for the
  gateway. It showed the logo over an idle log, sometimes for minutes. Starting the Compose stack
  no longer blocks the screen, so the spinner keeps turning while images download.
* **init:** a Vite app gets `vite: ^8`, which current `@vitejs/plugin-react` requires (`^6` failed
  the install with ERESOLVE), and a `build: vite build` script, without which nothing produced the
  `./dist` that `app.static_dir` serves. A new project's package.json has `"version": "0.1.0"`.
* **init:** `.env`'s `SITE_URL`, where auth emails send people back to, is the address a static or
  proxied app is served on (the gateway's port on Docker). It was `http://localhost:3000` for every
  project, where nothing listened.
* **init:** in an existing package.json, `@supatype/cli` and `@supatype/types` go in
  `devDependencies` as they do for a new project, and the `seed` script runs `supatype seed`. It ran
  `tsx seed.ts`, which loads the seed module without calling it.

## 0.8.0 (2026-11-02)

### Breaking Changes

* **schema:** a `?` on a model field (`due?: string`) is refused, naming `Model.field` and saying to
  write `Optional<>`. It read as nullable but compiled to a `NOT NULL` column.
* **generate:** `supatype generate --connection` is refused as an unknown option. Generate writes the
  types from the schema file and never opened a database, so the option was accepted and ignored.
* **seed:** a seed file's `export const config = { transaction: ... }` is refused, and `transaction`
  is gone from `SeedConfig`. It was validated and never sent: every seed file runs in a transaction
  of its own (all of them in one with `--atomic`), and the engine cannot run one outside it. Any
  other key `config` does not have (a misspelt `runonce`, say) is refused too, rather than ignored.
* **realtime:** the service's process entry is `dist/main.js`; `dist/index.js` only exports and no
  longer starts a server, so an `overrides.realtime` naming `packages/realtime/dist/index.js` exits
  at once. Point it at `packages/realtime/dist/main.js`.

### Features

* **init:** `supatype init <dir> --example <name>` starts from `examples/<name>` of the release
  matching the CLI (`v<version>` on GitHub), with every `workspace:` dependency pinned to
  `^<version>`. An unknown name is refused with the list of examples in that release, and so is an
  example holding a file named with `..`, a backslash, a NUL, a leading drive (`C:`) or an absolute
  path, or one that resolves outside the directory; nothing is written then. A colon anywhere in a
  name is refused too, since on Windows `docs/a:b.md` writes a hidden stream of a file `docs/a`.
  Such a name elsewhere in the repository does not stop an example. Schema snapshots are restored
  with the same checks, and `push` refuses a schema file named in a way restore would refuse.
  `supatype dev` warns instead and pushes without a snapshot, so it does not stop on every save.
* **seed:** `authUser: { connect: { id } }` on a relation to the auth user (`RelatedTo<SupatypeAuthUser>`)
  writes the relation's key column. It failed with "`supatype:user` is not a model in this schema".
  The generated `...Create` type still offers the key column (`auth_user_id`) rather than `authUser`;
  that comes from the engine.
* **schema:** `Geo<"polygon">` and `Geo<"linestring">` compile to `GEOGRAPHY(POLYGON, 4326)` and
  `GEOGRAPHY(LINESTRING, 4326)`. Every `Geo` field was a point whatever it said; a bare `Geo` still is.
* **keys:** `supatype keys` writes into `.env` when there is one, filling only the blank keys, as
  `--write` did. `--print` only prints. `--write` still works, so scripts and docs written for 0.7.0
  keep running. With no `.env` the keys are printed, with a line saying how to have them written.
  `--print` with no secret anywhere exits 1 rather than printing keys signed with one it made up and
  kept nowhere. `--print` checks the secret as writing does, since printed keys end up in a `.env`
  all the same: at least 32 characters, and for a given one, no whitespace, `#` or quotes.
* **keys, self-host, init, dev:** one rule for the `JWT_SECRET` keys are signed with. `.env`'s always
  wins. A shell `JWT_SECRET` is used only when `.env` has none, and is then written into `.env`; one
  that differs from `.env`'s gets a single warning line saying `.env`'s is used, and is never
  refused. Only a `keys --secret` that differs from `.env`'s is refused. Docker Compose reads the
  shell ahead of `.env`, so every compose command now runs without the shell's `JWT_SECRET`,
  `ANON_KEY` and `SERVICE_ROLE_KEY` when `.env` defines that name, and without a shell key the stack
  would not accept under `.env`'s `JWT_SECRET` (another secret, another role, or expired):
  `supatype dev` on docker with a different shell `JWT_SECRET` started services that refused every
  key with 401. A shell key the stack accepts still fills a blank one. `push`, `status` and the
  other commands calling the local stack follow the same rule, and send `.env`'s `SERVICE_ROLE_KEY`,
  the name the stack is started with, and never a `SUPATYPE_SERVICE_ROLE_KEY` there. When a
  `JWT_SECRET` is newly written into `.env` (given or generated), `keys` and `self-host compose up`
  sign both keys again and say so, since keys already there cannot verify against it. A secret is
  checked before anything is written: at least 32 characters, and for one written into `.env`, no
  whitespace, `#` or quotes. `compose up` used to write keys signed with a short secret and then
  refuse it, leaving keys that were never re-signed once the secret was fixed. `init` warns and
  generates a secret when the shell's is unusable, and never exits mid-wizard over the keys.
* **keys, dev:** `NEXT_PUBLIC_SUPATYPE_ANON_KEY` is written beside the `VITE_`, `PUBLIC_` and
  `EXPO_PUBLIC_` copies, and `NEXT_PUBLIC_SUPATYPE_URL` wherever the other URL copies are.

### Bug Fixes

* **functions serve:** a project with `functions/.env.local` serves again. The file was handed to
  Deno as `--env-file <path>`, two arguments, and Deno takes the value only after `=`, so it ran
  `.env.local` as the script and served nothing. `functions new` creates that file, so every project
  that had made a function with it was affected.
* **dev:** native dev's port-in-use message says which port to move ("Move this project's database
  port with ..."). It read "Move this project's with ...".
* **dev, functions serve, functions worker:** a function that fails to load answers its own route
  with a 500, `function_load_failed` and why, and every other function keeps serving. A module that
  threw on import, did not parse, or exported no handler stopped the router (or the deployed
  worker) starting, so every function answered 502.
* **dev:** native dev writes a bucket declared `custom` as not public in the object store's
  `buckets.json`. It copied `public: true` from the declaration, so the store listed a custom
  bucket as public, which the store and the storage service never do.
* **hooks:** the `beforeChange` scaffold from `supatype hooks new` no longer says the service role
  bypasses hooks. The server fires them for every write through the API, service-role key included;
  only direct SQL, seeds and migrations skip them.
* **dev:** a blank mailer setting in `.env` no longer erases the one `email` in `supatype.config.ts`
  sets. `init` scaffolds `SUPATYPE_SMTP_HOST=`, `SUPATYPE_RESEND_API_KEY=` and the rest blank, and
  native `dev` applied `.env` over the config, so a project with its SMTP host or Resend key in the
  config got the noop mailer and sent nothing. A value in `.env` still wins over the config.
* **app, status, functions serve:** the local gateway address follows `.env`. `app add` printed the
  app URL, `status` the API URL, and `functions serve` gave functions `SUPATYPE_URL`, all on the
  default port 18473 whatever `SUPATYPE_KONG_PORT` said, so after `dev` moved Kong to another port
  they pointed at whichever stack held 18473. They now use `.env`'s `API_EXTERNAL_URL`, else
  `SUPATYPE_KONG_PORT`, as `ctx.publicUrl` already did.
* **pull:** a uuid `id` column is drafted as `UUID`. Every one was drafted as `SupatypeAuthUserId`,
  which declares the key to be an auth user's id; telling the two apart needs the schema of a foreign
  key's table, which the engine does not report yet. A drafted model also names its table
  (`tableName`) when its model name would not map back to it, as `HTTPLog` or `Orders` do, so a push
  of the draft does not create a second, empty table.
* **plugins:** `plugins add` and `plugins list` no longer claim a plugin is in use. `add` said
  "installed and registered" and `list` showed every compatible plugin as "active", but nothing in
  Supatype loads plugins yet. Both now say the plugin is installed and that it is not loaded.
* **functions:** the scaffolded `functions/_shared/context.ts` says where `ctx.env` comes from: the
  functions directory's `.env.local` (or `SUPATYPE_SHARED_ENV_FILE`), then `.env.<function>.local`,
  which wins. It said `.env`, which is never read for it.
* **dev, functions serve:** the local functions router loads and guards handlers as the deployed
  worker does. It accepted only `export default`, so a function exporting a named `handler`, which the
  worker serves, failed to load locally; a module with neither answers its own route with an error
  naming it. It also gave every function the service-role key, in `ctx.serviceRoleKey` and in `Deno.env`, where the
  worker takes the key out of the environment before importing any handler and grants it only to the
  routes `functions.serviceRole` lists, and to hooks. The router now does the same, so a function that
  relies on the key without being listed fails locally rather than once deployed. The key is still
  granted after `--watch` reloads the router on a change, however the run before it ended: a function
  that failed to load, an unhandled rejection or a crash no longer leaves every later reload without
  the key until `dev` restarts. The router reads it from a file in `.supatype/`, readable by its owner
  only, rather than from the environment it takes the key out of. The file is removed when `dev` or
  `functions serve` stops, Ctrl+C included, and each `functions serve` has a file of its own.
* **dev, functions serve:** native `dev` and `functions serve` run the functions worker the deployed
  image runs (packages/functions-worker), not a router the CLI generated to copy its rules, so the
  two can no longer drift: the copy had already differed on which exports it took, who got the
  service-role key and which env files it read. The CLI carries the worker's source and writes it to
  `~/.supatype/cache/functions-worker/`. Native `dev` now also serves model hooks from `hooks/`, as
  the compose stack does, including in a project with hooks and no functions, and picks up a hook
  added while it runs; `functions serve` picks up a function added while it runs.
* **functions:** `ctx.env` reads `.env.local` and `.env.<function>.local` with the CLI's own dotenv
  parser, so `KEY="value"` is `value`, an inline ` # comment` is dropped and `export KEY=` is read,
  as the CLI and compose read a `.env`. The worker kept the quotes and the comment.
* **dev (native):** runs the storage service (packages/storage) on this machine instead of the
  server's built-in object store, so bucket rules, `maxSize`, `accept`, `access_mode`, caller rules
  and image transforms are the ones a deployment enforces. Its objects live under
  `~/.supatype/projects/<project>/storage-service/`; the first start imports the buckets and objects
  the server's store held, and each later start imports what changed there since, so what the
  server's store took while the service was down reaches it and an object deleted in the service
  stays deleted. An object the service refuses is skipped and named once. The old files stay for
  one release: the next CLI release removes them and says which, keeping and naming the objects the
  service refused. The service comes
  from a per-platform archive on the CDN (`storage/v<version>/`, signed like every component), or
  `overrides.storage`; its port is `SUPATYPE_STORAGE_PORT` (default 8002). When it cannot start, dev
  says so and the server's store answers as before.
* **self-host:** the compose stack serves functions from `functions.path`. The functions worker, the
  server and the control plane were all told `/project/functions` whatever the config said, so a
  project keeping its functions elsewhere had every one answer 404; hooks were likewise fixed at
  `/project/hooks` rather than following `supatype.root`. A `functions.path` or `supatype.root`
  outside the project directory is refused with a message saying why, since the stack mounts only
  the project. `functions deploy` names the real directory instead of a fixed `functions/`.
* **dev, self-host, init:** Resend and SES settings reach the auth server. Native `dev` sent them as
  `RESEND_API_KEY`, `RESEND_FROM` and `SES_FROM`, which the server does not read, docker `dev` sent
  none of them, and the self-host compose file had no way to pass them, so `email.provider: "resend"`
  or `"ses"` fell back to the noop mailer and sent nothing. All three now use
  `SUPATYPE_RESEND_API_KEY`, `SUPATYPE_RESEND_FROM` and `SUPATYPE_SES_FROM`, and the compose file
  passes them through from `.env`. `init` scaffolds the email settings under those names too, and
  SMTP's as `SUPATYPE_SMTP_*`; the unprefixed `SMTP_HOST` and the rest it used to write were never
  read either. Rename any of these already in a project's `.env`.
* **dev:** magic-link, confirmation, invite and recovery links in native `dev` open the auth
  server's verify endpoint. They pointed at `http://localhost:<port>/verify` and 404'd: the external
  URL ends in `/auth/v1`, and the server's default `/verify` replaced that path rather than adding to
  it. Native `dev` now sets the same `/auth/v1/verify` paths the compose file does.
* **migrate:** restoring a migration's schema sources refuses a file that lands beside the project
  under a path starting with the project's own (`/srv/app2/x.ts` for `/srv/app`). The check compared
  string prefixes, so it took that file for one inside the project. The snapshot is now read by the
  same tar reader as `init --example`, so a name with a backslash, a NUL, a leading drive or an
  absolute path is refused too (a backslash was read as a separator), an entry naming the project
  root itself (`./`) is refused rather than failing on write, and a name that only starts with two
  dots (`..notes/x.ts`) is restored rather than refused. The backup taken before a restore copies
  the files the snapshot overwrites, not the paths its manifest lists, which were never checked.
* **schema:** an `id: SupatypeAuthUserId` primary key under `create: Owner<"id">` (also inside `Any`
  or `All`) no longer gets a `gen_random_uuid()` default. A random id names no user, and the default
  kept the engine from defaulting the column to the caller, so an insert leaving `id` out was
  refused. Under any other create rule the key keeps its random default, as nothing else fills it.
  The generated `Insert` type leaves `id` optional either way, since the database fills it.
* **self-host:** `self-host native backup`, `serve`, `reload`, `status`, `logs` and `install-service`
  run their own action with their own options. They were declared as executable subcommands, so
  their options and actions landed on `self-host native` and `self-host`.
* **seed:** a seed file in a project without `"type": "module"` (a Next.js app) can import
  `@supatype/cli/seed`. The export map had only an `import` condition, and a CommonJS seed failed
  with `ERR_PACKAGE_PATH_NOT_EXPORTED`.
* **seed:** a failure whose message already carries its remedy (a column the database does not have)
  prints the remedy once, not twice.
* **init:** a new project depends on `@supatype/client`, pinned like the other packages; the
  generated `supatype/generated/client.ts` imports it.
* **init:** the wizard does not ask the project name `init <name>` already gave, does not ask for
  production storage when production is decided later, and shows a yes/no prompt's default as `Y/n`
  or `y/N`. `init --mode standalone` leads its next steps with the self-host steps, then local
  development.
* **app:** `supatype app add` and `app remove` rewrite `supatype.config.ts` at its own indentation and
  keep it valid TypeScript (they wrote `mode: "proxy",,` against init's config, and a comma in a
  comment after the last entry was taken for its separator), and the same for the `server` block
  `supatype add domain` writes. In a dev project they say to restart `supatype dev`, which keeps
  serving the old app until it restarts; in a self-hosted one, to run `self-host compose up -d`, which
  renders the compose file itself.
* **dev:** "Create an admin user now?" is asked once per project. A "no" is kept in
  `.supatype/admin-prompt.json`, so later starts neither ask nor wait; a run that is not interactive
  was never asked.
* **security:** a project with no `JWT_SECRET` gets one in `.env` from `dev` or `keys`: the shell's
  when usable, else a generated one. Before, it signed with a published fallback, and the docker dev
  path wrote that fallback into the `.env` a self-host deployment reads. A secret already in `.env`
  is kept, whatever it is. A native dev project that never had one signs with the new secret, so its
  existing sessions sign out once.
* **push:** on a native dev stack, the service-role key push uses to create storage buckets is the
  project's, from `.env`, as on docker. It was signed with the published dev secret, which a stack
  running with its own `JWT_SECRET` refused with 401.
* **env:** `.env` is read the way Docker Compose reads it, through one parser: `KEY=x  # note` is
  `x`, a quoted value keeps its `#`, `export KEY=` is understood, and the last assignment of a key
  wins. The CLI kept ` # note` in the value and read the first of two assignments, so it could sign
  keys with a secret, or wait on a port, that the stack did not have (F14:
  `SUPATYPE_DEV_DB_PORT` appended a second time was ignored). Updating a key assigned twice leaves
  one line for it.
* **dev, self-host:** database passwords are encoded in every connection URL the CLI builds. The
  compose file cannot encode them, so the commands that start or recreate containers (`dev` at
  startup, and `self-host compose up`, `render` and `restart`) refuse a `POSTGRES_PASSWORD`,
  `AUTHENTICATOR_PASSWORD` or `SUPATYPE_SQL_EDITOR_PASSWORD` holding a character that breaks a URL,
  naming the variable and how to generate a safe one. Writing the compose file does not check, so
  `update` and the dev watcher never exit over a password an older stack runs with. `push`, `diff`
  and dev's database recovery, which start only the database, print the same message as a warning.
  `self-host compose down`, `status` and `logs` run against the compose file already on disk rather
  than rewriting it from the current config, so such a stack can still be stopped and inspected.
  With no compose file on disk yet they render one, without the check.
* **self-host:** `self-host compose logs --service <name>` shows that service. The option was
  taken by the hidden native `logs` command, declared in a way that attached its options to
  `self-host` itself, so every service was shown. The other native commands had the same fault.
* **dev, self-host:** `compose up` failing with "all predefined address pools have been fully
  subnetted" says Docker is out of network addresses, how many Supatype networks there are, and that
  `docker network prune` frees the unused ones.
* **cli:** running the CLI from a monorepo checkout that has not been built says to run
  `pnpm install && pnpm build` at the repository root, rather than a bare "Cannot find module".
* **self-host, dev:** storage has no quota and no per-file limit unless `.env` sets one.
  `STORAGE_QUOTA`, `TIER_MAX_UPLOAD_SIZE`, `MAX_UPLOAD_SIZE` (bytes, `-1` for unlimited, the
  default) and `PROJECT_TIER` now reach the storage service, which on its own applied the free
  tier's 1 GiB quota and 50 MB file limit to every self-hosted and local project.
* **dev, push, self-host:** `DATABASE_URL` follows a database port exported in the shell
  (`SUPATYPE_DEV_DB_PORT`, or `SUPATYPE_DB_PORT` for a self-host stack). Compose binds the shell's
  port, and the URL was reconciled against `.env` alone, so seeds and host-side commands reached a
  port nothing listened on. The shell's port is the run's: the URL changes for that run and `.env`
  keeps its own.
* **dev, self-host:** a project moved from native dev to Docker routes realtime and functions to the
  stack's own services. The compose render left native's `realtime_url` (a host port) in
  `.supatype/manifest.json`, so every realtime request answered 502.
* **dev:** native dev routes functions to the Deno the server runs. It kept the
  `functions-worker:8001` URL `init` writes for the compose stack, so every function answered 502
  with "lookup functions-worker: no such host".
* **dev:** native dev checks the port functions run on (8001, or `SUPATYPE_DENO_PORT`) before it
  starts, as it does Postgres, the server, PostgREST and realtime, and stops naming the variable
  that moves it. With the port taken, Deno failed after the stack was up and every function
  answered 502. The port checked is the port the server gets: an exported `SUPATYPE_DENO_PORT`,
  else the one in `.env.local` or `.env`, else 8001. A blank `SUPATYPE_DENO_PORT=` in `.env` leaves
  8001 rather than reaching the server as an empty port.
* **update:** `supatype update` exits 1 naming each component it could not fetch. A run where every
  download failed ended on "All components are up to date." with exit 0, and a pinned version was
  written into `supatype.config.ts` even when its download had failed.
* **init:** `supatype init` uses an exported `SUPATYPE_KONG_PORT` as the project's gateway port, in
  `.env` and in what it prints, and the wizard does not ask for one. It chose its own port, so `.env`
  and the "API on" line named a port the stack, which binds the shell's, never listened on.

## 0.7.0 (2026-10-27)

Highlights: `adopt` takes what a push refuses, with `--key`, `--release` and `--reclaim`, and
declares adopted columns in the schema; push asks before restoring access changed outside Supatype,
offers to declare a rename before dropping data, and records an audit trail; `doctor --rebaseline`
and doctor's drift view; `auth.providers` and `api.corsOrigins` in `supatype.config.ts`;
`SUPATYPE_PROJECT_NAME` and `--project-name`; the engine's LICENSE saved beside a downloaded engine;
every host connection uses one resolver; dev stops when the process that started it exits. For
self-host, the gateway decides CORS, compose mounts use absolute paths, and
`self-host compose restart` recreates one service. Upgrading from 0.3.x: read `UPGRADING.md`.

### Breaking Changes

* **schema:** `AutoIncrement<T>` compiles to an identity column generated by default
  (`GENERATED BY DEFAULT AS IDENTITY`, `Identity<T, "by-default">`) rather than `SERIAL`, marked
  `autoIncrement: true` in the AST. A serial column made when it compiled to one satisfies it: every
  push leaves it exactly as it is, with no change and no warning. An explicit `Identity<...>` on a
  serial column converts it.
* **security:** `supatype dev` no longer writes `STUDIO_OPEN_DEV` into the compose file, and the
  server no longer reads it. With it set, the server's Studio proxy admitted unauthenticated
  requests as the service role, and dev allows every CORS origin, so any web page open in the
  developer's browser could read and write the whole database through it. Studio itself never used
  it: it always asked for a sign-in. Nothing changes for Studio in dev; scripts that called
  `/studio/proxy` without a session must sign in or use the service role key directly.

### Features

* **schema:** identity and stored generated columns. The schema compiler reads the options form
  (`Int<{ identity: "always" }>`, `Float<{ generated: "price * qty" }>`) and the aliases
  (`Identity<>`, `Generated<>`, `AutoIncrement<>`) into one AST encoding (`identity: "always" |
  "byDefault"`, `generated: { expression, stored: true }`), refusing an identity on a non-integer,
  both at once, or either with a default. The generated client types make a generated column and an
  identity `always` column `?: never` on insert and update; an identity `by-default` column is
  optional on insert. `Generated<T, "<sql>">` is the supported form for a generated column, on every
  type; there is no per-type options form to use instead.
* **push, diff, doctor, adopt, dev, deploy:** a schema with identity or generated columns is sent only
  to an engine that lists `identity_columns` in its capabilities (a linked target's
  `GET <schema base>/capabilities`, the engine binary's `capabilities`, the compose engine's). Any
  other is refused before anything is sent, naming the fields: update the engine, or declare them as
  plain columns and make the change in the database yourself. An older engine would have dropped
  them and pushed plain columns. A push also still refuses them on an engine pinned before 0.7.0.
* **push:** taking a column's identity away, or its generation expression, is destructive like a
  drop: the push lists it and asks first (`--yes` to agree without a prompt), and the engine refuses
  it without `--force`.
* **adopt, pull:** an identity or generated column is declared as one, from what the engine's
  introspection now says (`Identity<number>`, `Identity<bigint, "by-default">`,
  `SmallInt<{ identity: … }>`, `Generated<T, "<expression>">`), and a serial column as
  `AutoIncrement<number | bigint>`, when the engine lists `identity_columns`; otherwise such a column
  is printed to declare by hand, and a serial is declared as `ServerDefault<Int>` as before. `adopt` used to leave every NOT NULL
  integer with no default to be declared by hand, since it could not tell an identity column from an
  ordinary one, and declared a generated column as a plain one.
* **adopt:** adopts only what was agreed to. After a preview and a yes at the prompt, it adopts the
  conflicts the preview listed and nothing the database grew since; `--key kind:table.name`
  (repeatable, engine 0.7.0+) adopts only the objects named; `--yes` alone adopts every conflict
  there is and lists what it took. If an object it was to adopt is no longer a conflict, nothing is
  written and it exits 1: "The database changed since the preview; run `supatype adopt` again."
  The adopt offered by `push` and `dev` likewise takes only what it showed.
* **adopt:** adopting a column declares it. `supatype adopt --key column:<table>.<name>` hands
  Supatype a column added outside the schema, and the CLI then adds the field to the model whose
  table it is (found by its table name, `tableName` included, in any schema file) and runs what
  `supatype generate` does, so the next `supatype push` treats it as an ordinary declared field.
  The field key is the column name and its type is one whose column is exactly the live one
  (`Optional<…>` when nullable, `ServerDefault<…>` when the column has a default), so the push
  changes nothing; the edit keeps the file's formatting and comments and is checked by reading the
  schema back, or undone (only when the file is still exactly what was written). In a terminal it
  shows the file, model and field line and asks first;
  `--yes` edits without asking. When the model cannot be found, the type cannot be declared
  exactly, or the edit is declined, the file is left alone and the field line to add, with the file
  and model, is printed; the adopt has still happened and it exits 0. Other adopted kinds are not
  fields and are unchanged.
* **adopt:** an empty key list (adopt nothing, only release) reaches the engine binary as
  `--adopt-none`, in one call, instead of a second preview first.

### Bug Fixes

* **schema:** `Blocks<PageBlock>`, where `PageBlock` is an alias naming a union of blocks
  (`type PageBlock = HeroBlock | ProseBlock`), declared no blocks at all: the compiler only knew a
  `Block<...>` written in place or an alias of one, and dropped anything else. Studio then offered
  no block to add and both generated files typed the field as untyped entries. Aliases of unions are
  followed now, and a member that is not a `Block` is refused with its name rather than dropped.
* **schema:** an array inside a block (`Block<"stats", { counts: Int[] }>`) was sent without its
  element type, so the engine refused the whole schema (``missing field `elementType` ``) and the
  client augmentation typed every such array `string[]`. It carries the element type now, and both
  generators type it by element (`number[]`, `boolean[]`).
* **security:** a `supatype dev` lock left behind by a dev that was killed made every later compose
  render dev. A lock now records its process and counts only while that process is alive; a stale
  one is removed.
* **config:** `api.corsOrigins` names the browser origins a standalone server allows besides the
  site URL. It reaches the server ahead of `SUPATYPE_CORS_ALLOW_ORIGINS` from `.env`, and an entry
  that is not an origin or `*` is refused when the config is read.
* **security:** `supatype push` (and `diff`, `adopt`, `update`) against a stack started with
  `self-host compose up` rendered it as a dev stack and recreated it that way: every origin allowed
  by CORS, the Studio proxy answering unauthenticated requests as the service role
  (`STUDIO_OPEN_DEV=1`, since removed; see Breaking Changes), the database moved to a loopback dev
  port, and dev values written over the operator's `.env` (`SITE_URL`,
  `SUPATYPE_MAILER_AUTOCONFIRM=true`, a dev `DATABASE_URL`). Every command that renders the compose
  file now uses one rule for its mode: dev while a `supatype dev` session holds the project, else the
  mode the running server is in, else standalone. The same rule keeps a `supatype dev` stack dev
  through `self-host compose restart` and `up`, which used to recreate it as standalone.
* **push:** a push to the project's compose stack, or to a linked self-host server, waits (at most
  40 s, one line while it does) until REST stops answering 503. PostgREST 14 refuses to serve until
  the schemas it exposes exist, so a fresh stack answers `PGRST002` until the first push, and after
  the push PostgREST can take about 30 s to retry; the push used to report success while REST still
  refused. `supatype dev` is unchanged: it pushes before PostgREST starts.
* **self-host:** the generated compose file names every bind mount by absolute host path and names
  its compose project. Its paths were relative to the project root, which only `--project-directory`
  makes them; a hand-run `docker compose -f .supatype/self-host/docker-compose.yml` resolved them
  against that folder instead, so the server lost its admin config, manifest, API config, functions
  and hooks (Studio said no schema had been pushed) and Docker left an empty
  `.supatype/self-host/.supatype` behind. New `supatype self-host compose restart <service>`
  recreates one service with the current config and `.env`, so there is no reason to type compose.
* **migrate:** `supatype migrate` writes the SQL a push would apply (to stdout, or `-o <file>`)
  instead of calling a history endpoint that applied nothing. Plain, the engine plans it without
  taking any lock an application waits on and the file records nothing, which its header says;
  `--record` has the engine rehearse the push so the file records the history and the ledger as a
  push does, taking a push's table locks while it runs. `--force` allows destructive changes and
  rewrites of large tables.
* **push, dev:** a change the engine refuses because it rewrites a large table (IN-C 3) goes
  through the same consent as a destructive one: a terminal is asked whether to lock the table
  while it is rewritten, `push --yes` applies it, and anywhere else it is refused with the command
  that applies it on purpose.
* **doctor:** the rebaseline consent is renamed: `supatype doctor --rebaseline --accept-access-drift`
  records policies, grants, labels and RLS changed outside Supatype as the baseline too (sent as
  `accept_access_drift`, or `--accept-access-drift` to the engine binary). `--overwrite-drift` is
  push's flag, which puts Supatype's definitions back, the opposite; on `doctor` it is now an error
  that names the new flag. What the engine would not rebaseline without it is listed as "Not
  rebaselined".
* **push, adopt, doctor, deploy, dev:** ownership flags are checked against what will run them
  before anything is sent. A linked cloud or self-host target is asked
  `GET <schema base>/capabilities`; a server without the route (404) or whose engine does not list
  the feature is refused with "this server does not support <flag>; update it" rather than sent a
  field it would drop (an adopt of the previewed keys used to become an adopt of everything, and a
  consent to overwrite drift was lost). The engine binary path asks the binary that will actually
  run (`supatype-engine capabilities`, or its version for an older one), so `overrides.engine` and
  an offline cached engine work without the CDN; offline with nothing cached says what to do.
  `push` now sends `overwrite_drift`, the engine's own field name, to every target.
* **push:** a policy, grant, label or RLS attribute the schema changes that was also edited outside
  Supatype is shown and asked about like any other access drift (the engine's `replace` with
  `drifted`), and `deploy` refuses it without `--overwrite-drift`.
* **push (docker):** when the engine refuses to overwrite access changed outside Supatype, the push
  shows each object and, in a terminal, asks; a yes pushes again with `--overwrite-drift`.
  `supatype dev --overwrite-drift` applies it to every push of the session.
* **adopt:** a busy engine (another push, adopt or rebaseline holds its lock) is reported in the
  engine's own words, "busy, try again", instead of an exit code and log lines.
* **adopt:** on a docker project an empty key list reaches the compose engine as `--adopt-none`; it
  used to be sent as no keys, which adopts every conflict.
* **adopt:** declaring an adopted column never puts back content the CLI did not write: a file
  edited while the prompt was open is left as it is, with the field to add printed. A field whose
  import would bind a name the file already has is printed for a person to alias instead of
  written, and the read-back now catches a duplicate identifier. New lines use the file's own line
  endings. A NOT NULL integer column with no default may be an identity column, which no field type
  declares, so it is printed for a person rather than declared as a required field. Adopting a table
  no longer prints "add this field by hand" for the columns its model already declares.
* **push:** declining the prompt to put back access changed outside Supatype exits 1 on every push
  path. On a linked or self-hosted target the push said "Aborted" and exited 0, so a script could
  not tell a kept hand edit from an applied push; the docker path already exited 1. Both now print
  the same message and apply nothing.
* **dev, self-host:** a project whose `POSTGRES_USER` (in the shell or `.env`) names any user
  other than `supatype_admin`, for example `postgres`, is now refused before compose starts, on
  the bundled database only. The bundled Postgres image runs as `supatype_admin`, and with any
  other user the `db` container exited and `dev` waited ninety seconds to say only that the
  database never became healthy. **Migrating:** set `POSTGRES_USER=supatype_admin` in `.env` and
  the same user in `DATABASE_URL`. If the stack's data volume was created as the old user, either
  create the role in it first (connected as the old user:
  `CREATE ROLE supatype_admin WITH SUPERUSER LOGIN PASSWORD '<POSTGRES_PASSWORD>'`) or start again
  from an empty database with `supatype dev --reset-db`. A Postgres you run yourself, as its own
  user, belongs in `database.external.url`, which this check does not apply to.
* **dev:** a first schema push that fails because Docker could not pull an image no longer says
  "The engine refused the schema push" and asks for the schema to be fixed. The engine never ran,
  so `dev` now says Docker could not pull the image, that nothing was applied, and what to do: for
  Docker Hub's pull rate limit, `docker login` or wait; otherwise check the network and the image
  tag. A registry that could not be reached is no longer retried as though Postgres were starting.

## 0.3.6 (2026-10-02)

### Features

* **push:** when the engine refuses tables Supatype does not manage, `supatype push` and
  `supatype dev` say which tables and that their declared access rules are not in force, and in a
  terminal offer to adopt them there and then: the SQL adoption would run is shown, nothing is
  applied without a second yes, and the push runs again afterwards. Without a terminal, or with
  `--yes`, nothing is adopted and the command to run is printed. On a docker project adoption runs
  through the compose schema-engine, so it reaches the stack's database. The refusal is read from
  the engine's JSON reason, with its wording only as the fallback for an older engine.
* **adopt, doctor:** `--no-cache` is hidden and does nothing but say it is no longer needed: both
  read the database live. It never worked from the CLI (Commander stores it as `cache: false` and
  the commands read `noCache`), and `doctor` would have passed it to an engine subcommand that does
  not accept it.

* **seed:** a seed file now exports a default function and describes writes rather than
  performing them. The calls are collected into a document that the engine validates against
  the schema, orders by foreign key, batches, and applies in one transaction. There is no
  connection to open, no SQL, no ordering to work out by hand, and a failure part way through
  leaves nothing behind. See `references/seeding.md`.
* **seed:** `db` is typed from the project's schema by a generated builder. A reference to the
  wrong model, a `where` on a column that does not identify a row, a time expression on a text
  column, or a currency amount as a float are all compile errors.
* **seed:** `upsert`, `createMany`, nested `create` on the inverse side of a relation, and
  `connect` by any unique key.
* **seed:** `$if` runs a block only when the database says so, evaluated by the engine at that
  position inside the transaction. `$sql` puts a raw statement in the same transaction and the
  same order as everything else.
* **seed:** `expr.now`, `expr.startOf`, `expr.ago` and `expr.default` are evaluated by Postgres
  at seed time, so a fixture calendar stays ahead of whenever it is run.
* **seed:** `--status` reports what has been applied to an environment, including whether a file
  has changed since it ran. `--atomic` runs every file in one transaction. `--connection` and
  `--environment` were added alongside.
* **seed:** every run is recorded in `_supatype.seeds`, inside the same transaction as the writes
  it describes, so the record can never claim a seed applied when it rolled back. A file may opt
  into `runOnce` for a genuine one-time backfill.
* **seed:** failures arrive in the schema's terms. `Organiser.slug is already taken`, with the
  file and the position in the document, rather than a Postgres constraint name.
* **seed:** exit codes distinguish a seed that failed (1) from an environment that is not set up
  (2), so CI can tell which one to retry.
* **seed:** the connection string is resolved from the flag, the config, the environment and the
  project's `.env` in that order, and when none of them has one the error names every source it
  tried. Connection strings are redacted wherever they are printed.
* **generate:** writes the seed builder beside the generated client. It needs no database and no
  running stack, which is what makes it safe to gitignore.
* **init:** the scaffolded seed uses the new contract and carries no connection string. The
  scaffolded `package.json` runs `supatype seed` and gains a `prepare` script so a fresh clone
  has a builder before anything imports it.
* **dev:** the database is always published to the host on `127.0.0.1`. Seeding is a host
  process, so the previous rule left a fresh project with a database nothing on the host could
  reach and a remedy nobody had reason to know about.
* **schema:** `After<>` and `Before<>` are parsed from the schema into the AST.
* **dev:** `--reset-db` starts from an empty local database. It removes the Postgres data volume
  and nothing else, after a prompt that names the volume. Without a TTY it is refused unless
  `--yes` is passed as well. Nothing in `dev` removes data without it.

* **generate:** a rich text column is typed as the document it holds on the way out and as
  `RichText | string` on the way in. The engine emits a trigger that normalises a plain string
  into a Lexical document on insert and update, so prose can be written as prose while a read
  always returns the document. The seed builder gets the same split, and a tightening with it:
  the column was typed as any JSON at all, so a seed could write a bare number into one.

### Bug Fixes

* **connection:** every command that runs the engine on the host finds the database the same way,
  in seed's order: `--connection`, `database.external.url`, `connection` in the config,
  `DATABASE_URL` in the environment, `DATABASE_URL` in the project's `.env`, then the project's own
  database. `supatype adopt`, `introspect` and `migrate` on a docker project took the URL in
  `.supatype/environment.json`, which describes the `db` container, and failed looking up the host
  `db` (supatype#85). `doctor`, `pull` and `admin` read only the process environment, never `.env`.
  The derived default for a docker project is now the published compose database rather than the
  native layout (`postgres:postgres@127.0.0.1:5432/<name>`), which a docker stack does not have.
* **storage:** a bucket's `update` rule reaches the engine. Every key other than `read`, `create`
  and `delete` was skipped without a word, so an overwrite rule the author wrote was never
  enforced. Any other key in a bucket's `access` is now an error that names it.
* **push:** every push prints the engine's warnings, as `supatype diff` does, without repeating
  the ones the diff before it showed. None did, so a push said nothing about a bucket operation it
  had just made unreachable, and the warnings found after applying were shown nowhere.
* **dev:** a failed first schema push no longer wipes the local database. Every failure was
  answered with `docker compose down -v`, which removes every volume in the stack, Postgres and
  storage alike, so a push the engine refused on purpose (a table Supatype does not manage, a
  destructive change) cost the developer their rows and uploaded files, and the second attempt
  then succeeded against an empty database. Only a database that is not reachable yet is retried
  now, and the retry only starts Postgres again. A refusal stops `dev` with the engine's message
  and exits non-zero; for unmanaged tables it names `supatype adopt` as the remedy.
* **generate:** the client augmentation follows the order the schema declares its models and
  columns in. It sorted alphabetically, which threw away an order the author chose and the AST
  preserved, and made it disagree with `types/database.ts` about the same table.
* **generate:** a `Slug` column is no longer demanded on insert. A trigger fills it, so the
  generated type was asking for a value the database was about to overwrite.
* **generate:** a rich text column is typed as the Lexical document it holds. It was
  `SerializedEditorState | string`, which made the augmentation disagree with
  `types/database.ts` about the same column in the same project.
* **generate:** the augmentation's columns are indented into the block that holds them.
* **generate:** the augmentation and the database types use the same named types for storage
  references and rich text, rather than one naming them and the other writing them out.
* **hooks:** the generated Deno stand-in for rich text loses its `| string` for the same reason,
  and a storage reference is declared beside it.
* **generate:** the generated output paths are resolved in one place. `generate` applied defaults
  and the seed runner did not, so a project that had configured no output got a builder written
  and then a run that reported it missing.
* **engine:** a failed seed is reported with its result document. The engine exits non-zero and
  prints what happened, and that was being discarded as a crash with no output.
* **seed:** a project pinned to an engine with no `seed` subcommand is told so, by name, before
  anything is resolved or downloaded. It got a usage error about an unrecognised argument, which
  names nothing about the project and reads like a broken install.
* **push:** a schema with a rich text column is refused on an engine that cannot normalise one.
  The generated types accept a string on the way in and promise a document on the way out, and
  the trigger is what makes the second half true; an older engine emits no trigger and rejects
  nothing, so the push succeeded and a later read returned what the types call impossible.
