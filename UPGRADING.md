# Upgrading to Supatype 0.38.1: deployed functions keep error text in the log

On a deployed project, a function that threw or did not load used to answer with the error's own text.
It now answers with a general message and a `request_id`. Find that ID in the function's log to see the
error. This applies to Supatype Cloud and to `supatype self-host compose up`.

- **An app that shows or matches the old `message`** has to change. To send a caller a message, return a
  response from the function. It is sent as it is.
- **An app that reads `available` from the `404`** for an unknown function has to stop. It is gone.
- **The codes stay the same:** `function_error`, `function_load_failed` and `not_found`.
- **`supatype dev` and `supatype functions serve`** still answer with the error's text.
- **A sign-in that uses PKCE** must send `S256`. The Supatype client already does. The `plain` method is
  refused.

# Upgrading to Supatype 0.38.0: large saves reach after-hooks in parts

An `afterChange` or `afterDelete` hook used to get every row of a transaction in one call, however many
there were. A save of more than 100 rows, or more than 1 MB of them, now comes in several calls, in
order. It needs a server that splits saves. An older one still sends everything at once.

- **A hook that treats each row by itself** needs no change.
- **A hook that acts once for each save**, such as one that sends a message or adds up a total, now runs
  once for each part. Check `ctx.part.last`, or add up the parts by `ctx.saveId`. The
  [hooks guide](https://supatype.com/docs/schema/hooks#large-saves-come-in-parts) shows both.
- **To get more rows in each call**, set `rowsPerCall` on the hook, up to 1,000, and raise its `timeout`
  with it.
- **Function calls:** each part counts as one.
- Run `supatype generate` to get `part` and `saveId` in the hook types.

# Upgrading to Supatype 0.35.0: pushes ask first, and one rule for redirect addresses

0.34.0 was not published. Its changes are part of 0.35.0 and are covered here.

## A failed session refresh no longer signs out

`@supatype/client` used to clear the session when a refresh failed. It now does so only when the auth
server itself refuses it. A network failure, a timeout, a 5xx, or a 4xx from a gateway or proxy (a
bandwidth limit, a missing route) keeps the session and tries again.

- **`getSession()` can return a session together with an `error`.** The access token has expired and
  has not been refreshed yet. Check `error`, not only `data.session`, before you treat the user as
  having a good token. This includes server rendering with `refreshExpiredToken: false`.
- **`onAuthStateChange`** passes that error as a third argument.
- **`SIGNED_OUT` comes later, or not at all,** where you relied on a failed refresh to send users to
  a sign-in page while offline or during an outage.
- **`signOut({ scope: "others" })`** keeps this device signed in.
- **A redirect that carries an error** no longer clears a session already saved in the browser. The page
  it opens is signed out, and other tabs and the next page load stay signed in.

## Pushes ask before they fill rows or widen access

A required field with no default, added to a table that has rows, gives each of those rows a
placeholder: an empty string, zero, `false`, empty JSON, or an enum's first value. `supatype push`
used to do that without asking. It now shows the column, how many rows it fills and with what, and asks.

A push that lets `anon` or `authenticated` do more on a table that already exists, such as a rule
changed from `Owner` to `Public`, used to apply without asking too. It now names who gains what, and
asks. Removing `tenanted` or a field's rule counts. Narrowing access and new tables do not.

- **If you run 0.33.1, upgrade.** It ships an engine that refuses these pushes but a CLI that cannot
  ask about them, so on a local Docker stack `supatype push`, with or without `--yes`, and
  `supatype dev` stop at the refusal.
- **CI and scripts:** a push without a terminal is refused and exits 1 until you pass `--yes`. To
  choose what the rows hold instead, make the field optional or give it a default.
- **`supatype dev`** does both without asking and prints the warnings. It still asks before it
  drops data or locks a large table.
- **Large tables on every route:** a push to Supatype Cloud, a linked server or a `--connection`
  now asks before it locks a table of more than 100,000 rows to rewrite it, as a push to the local
  stack already did.
- **`supatype deploy`** now asks too, and about dropped data, which it used to delete without a
  question. Without a terminal it stops before it sends or builds anything, and exits 1. A CI job that
  should apply such changes needs `supatype deploy --yes`. `--app-only` and `--skip-build` push no
  schema, so they are unaffected.
- **The MCP `push` tool** refuses each until the call carries `confirmDestructive: true`.

## Redirect addresses of sign-in clients

Server 2.37.0 holds the redirect addresses of every OAuth client to one rule, stored clients included.
There is no migration, and most projects need to do nothing.

- **An address may not contain** a comma, a space or a control character.
- **A client that registered itself** needs an `https` or loopback address. One that stored an app
  scheme such as `myapp://` must register again. A client an administrator registered may still use one.
- **The redirect allow list:** an `http` or `https` entry with a user name in it, such as
  `https://user@host`, no longer matches.

# Upgrading to Supatype 0.33.0: the functions worker secret

The functions worker now refuses model hooks, the log tail and the function list unless the call is
signed with a per-project secret, as the API server signs its own (`SUPATYPE_WORKER_SECRET`). A
signature is good once, for 60 seconds, so the server's and the worker's clocks must agree to within
that. Ordinary function calls and health probes are unchanged.

- **Self-host and `supatype dev`:** update the CLI and run `supatype self-host compose up -d` (or
  `supatype dev`). The CLI adds the secret to `.env` and recreates the server and the worker
  together. Do not use `compose restart` to upgrade: it keeps the old file and the old images.
- **Pinned server:** a `versions.server` older than 2.34.0 is refused, and so is a
  `SUPATYPE_SERVER_IMAGE` override tagged with an older version. An override with no version in its
  tag (a digest, a local build) is not checked, so move it to 2.34.0 or later yourself.
- **By hand, with a compose file of your own or one you do not render again:** put the same random
  value in `.env` (`SUPATYPE_WORKER_SECRET=$(openssl rand -hex 32)`), and pass it to both services:
  `SUPATYPE_WORKER_SECRET: ${SUPATYPE_WORKER_SECRET}` under `environment:` of `server` and of
  `functions-worker`. Without it on the server nothing is signed, and without it on the worker
  everything signed is refused. Then move the server's image first and the worker's after it. A new
  server with an old worker works. An old server with a new worker has every hook refused, so hooked
  writes fail.
- **Function code is kept from the project's secrets, but not sandboxed:** reading or importing the
  `.env*` files at the project root, the CLI's credentials in `.supatype/`, and on Linux `/proc` and
  `/sys`, is refused by path in the self-host stack, `supatype dev` and `supatype functions serve`.
  This stops mistakes and most dependencies. Code that sets out to can still reach a file by a path
  the refusal does not recognise: through a linked directory of a workspace or pnpm project, or, in
  local dev on Windows, by another of Windows' names for the file. Do not run code you do not trust.
  Everything else in the project is readable as before.

# Upgrading to Supatype 0.7.0

These notes cover moving a project from engine 0.6.0 (CLI 0.3.x) to the 0.7.0 release. Read
**Before you upgrade** first; the rest is grouped by area, and each item says what changed and
what, if anything, you need to do.

## Before you upgrade

1. **Upgrade the CLI and the engine together.** 0.7.0 needs both: the CLI marks auth user ids in
   the schema it sends, and the engine refuses some owner rules without that mark (see
   [Ownership rules](#ownership-rules-are-checked)). Update the CLI first
   (`npm install -g @supatype/cli@latest`, or `supatype self-update`), then run `supatype update`
   for the engine and images. `supatype update` does not update the CLI.
2. **On self-host, deploy the new realtime image with the engine, or before it.** The first 0.7.0
   push turns on `REPLICA IDENTITY FULL` for every model table (see [Realtime](#realtime)). An
   older realtime image would then put the whole old row in DELETE events. The order is:

   ```bash
   npm install -g @supatype/cli@latest   # or supatype self-update
   supatype update
   supatype self-host compose up -d
   supatype push
   ```
3. **Push once.** The first push from 0.7.0 records the objects 0.6.0 made as Supatype's, with
   no prompts of its own, and asks once to move pgvector and `unaccent` out of `public` (see
   [Extensions](#extensions-move-to-the-extensions-schema)). `supatype doctor` lists the objects
   0.6.0 made as `claimed` until then. If someone edited a policy or
   RLS setting by hand under 0.6.0, the push stops with `security_drift` instead of overwriting
   it; review the difference interactively, or pass `--overwrite-drift` to put Supatype's
   definitions back.

## Version numbers

- A release engine prints `supatype-engine 0.7.0`. Every other build prints the next version with
  the commit: `supatype-engine 0.7.0-dev+1a2b3c4d5e6f`. The same string is stored as
  `engine_version` on every migration row, so you can tell which build applied a change.
- `supatype-engine capabilities` (and `GET /capabilities` on the engine server) reports the
  version and the features the binary supports. New in 0.7.0: `identity_columns`,
  `migrate_record`, `online_ddl` and `push_audit`. The CLI checks features, not version numbers,
  and tells you to run `supatype update` when the engine lacks one a command needs.

## Ownership rules are checked

An `Owner<"field">` rule that could never match is now an error, not a policy that silently
denies everyone.

- **The owner must be something that can hold the caller's id:** `"id"`, a relation whose key is
  on this model, or a field of type `UUID` or `SupatypeAuthUserId`. Otherwise:
  `Model 'Post': Owner<"author"> is invalid: field 'author' is a relation that keeps its key on
  the other model. An owner must be "id", a relation field, or a field of type UUID or
  SupatypeAuthUserId.`
- **A relation must reach a user.** Owning through a relation to a model that is neither keyed by
  a `SupatypeAuthUserId` nor owned itself is refused: `... it reaches model 'Team', which is
  neither a user model (keyed by a SupatypeAuthUserId) nor owned by an Owner rule of its own, so
  no caller's id could ever match it.` Key that model by `SupatypeAuthUserId`, give it an Owner
  rule, or own the row through a field that holds the user's id.
- **Ownership is followed through one relation.** A longer chain is refused (`... a chain of more
  than one relation, and ownership is followed through one`). Own the model through a field that
  holds the user's id, or own the middle model directly.
- **Plain UUID owners warn.** `Owner<"owner_id">` on a plain `UUID` field still works, with a
  warning: `Declare 'owner_id' as SupatypeAuthUserId if it holds an auth user's id: nothing
  checks that it does.`
- **Fixed:** a related model with `read: Public` and `update: Owner<"user_id">` used to get a
  policy that never matched. It is now joined and compared on `user_id`.

**What to do:** declare user-identity keys as `SupatypeAuthUserId`, shorten any ownership chain
longer than one relation, and push.

## Auto-increment columns use IDENTITY

- A new table's auto-increment column is `GENERATED BY DEFAULT AS IDENTITY`.
- An existing table keeps its style: a table numbered by a `serial` gets serial columns, so one
  table is never numbered two ways. Existing serials are never converted, and `doctor` does not
  report them.
- Declaring a field `Identity` on a serial column converts it, with a warning: its default and
  sequence are dropped and numbering continues from the rows already there.
- Removing an identity or a generation expression needs `--yes` on `push`.

## Renames are declared, never guessed

0.6.0 paired a dropped and an added column by name similarity and renamed them without asking,
which could merge two different columns. 0.7.0 only renames what you declare. An undeclared drop
plus add is a drop and an add, and needs your consent like any other destructive change.

- **Record a rename** with `supatype rename member.name member.title` (a column) or
  `supatype rename member members` (a table). It is written to `supatype/renames.json`; commit
  that file.
- **In a terminal**, `supatype dev` and `supatype push` ask once, before the "drop the data?"
  question: `Was member.name renamed to member.title? (recorded in supatype/renames.json)`. A yes
  records it and the push runs again.
- **Off a terminal** (CI), the push is refused and prints the `supatype rename ...` lines to run.
- **Every push replays the journal**, so a staging or production database still on the old name
  renames rather than drops. `supatype rename --prune` removes the entries a database's history
  records as applied.

## Who pushed what

Each migration row now records `pushed_by`, `pushed_via` (`cli`, `studio`, `cloud` or
`self-host`), `pushed_from` (a CI run URL or the host name), whether the identity was verified,
and the renames it applied. The CLI sends your git `Name <email>` (unverified); self-host and
Cloud record the authenticated identity. `supatype migrations list` and Studio's migration history
show them. The columns are added to `_supatype.migrations` on the first push.

## Pushes wait less and lock less

- **Lock waits:** a push waits at most 3 seconds for each table lock, and retries up to 4 times
  with a growing pause, so it gives up within about 25 seconds instead of waiting 30 seconds per
  lock. When it gives up, nothing is applied and the message names the session holding the lock:
  `The push could not take AccessExclusiveLock on post in 4 attempts, each waiting 3s, and nothing
  was applied. It is held by pid 4242 ...`. Adopt, rebaseline, rollback and the first
  bootstrap try once.
- **Online changes on tables with rows:** new indexes are built `CONCURRENTLY` after the
  migration commits; new foreign keys and checks are added `NOT VALID` and validated afterwards;
  `SET NOT NULL` and new unique constraints no longer scan or build under an exclusive lock.
  Unchanged policies, triggers and views are no longer recreated on every push. If a step after
  the commit fails, the push reports `validation_failed` with the steps, and `doctor` shows them as
  pending.
- **Large rewrites ask first:** a change that rewrites or scans a table of more than 100,000 rows
  is refused off a terminal until you pass `--yes`, because it blocks reads and writes on that
  table until the push commits.
- **Refusals have stable reasons.** The engine answers HTTP 409 (or prints
  `{"status":"refused","reason":...}`) with `lock_unavailable`, `validation_failed`,
  `engine_busy`, `security_drift` and others, so scripts can branch on the reason.
- **`supatype migrate`** now writes the SQL a push would run without applying or recording it.
  `supatype migrate --record` writes a file that records history as a push does.

## Realtime

- **DELETE events respect read rules.** Realtime judges a DELETE against the whole deleted row and
  delivers it only to subscribers who could read that row. 0.6.0 delivered every DELETE, with the
  row's key, to anyone subscribed to the table.
- **`REPLICA IDENTITY FULL`.** To give realtime the whole deleted row, every push sets
  `REPLICA IDENTITY FULL` on each model and junction table it manages. Tables Supatype does not
  manage are left alone. If you set a table back by hand, `doctor` reports it and the next push
  restores it. Without FULL, realtime sends no DELETE events for a table with read rules, rather
  than guess.
- **Deploy order:** see [Before you upgrade](#before-you-upgrade). The realtime image must be
  the 0.7.0 one before the first push.
- **Supatype Cloud free tier:** realtime is now on for Free projects, at the plan's concurrent
  connection limit (see the pricing page).

### WAL volume

With `REPLICA IDENTITY FULL`, every `UPDATE` and `DELETE` on a model table writes the whole old
row to the write-ahead log, not only its key. Inserts are unaffected. On write-heavy tables with
wide rows, expect noticeably more WAL: more disk, more replication traffic, larger base backups
and WAL archives. A slow realtime consumer also reaches the replication slot's retention limit
sooner (`max_slot_wal_keep_size`, 4 GB in the `supatype/postgres` image). Realtime needs
`wal_level = logical`; the image sets it, and the CLI's database check tells you how to set it on
your own Postgres.

## Field rules on INSERT

Field write rules (`access.fields`) are now judged on INSERT against the row being stored, defaults
included, as Postgres RLS `WITH CHECK` does. 0.6.0 judged them against a row of NULLs, so a rule
that reads the row (`Owner<"id">`, `OwnerFrom`, a membership) never passed on create and the value
was silently replaced by the column default: a user creating their own row could not set their own
owner-only field. Now an `owner_id DEFAULT auth.uid()`, a `gen_random_uuid()` key or a serial key is
what the rule reads.

| The caller sends | What happens |
|---|---|
| A value the rule allows | It is stored. |
| A value the rule refuses, other than the column's default | The insert fails with `42501`: `permission denied for column <column> of relation <table>` with masking in views (tier 2), `column "<table>"."<column>" cannot be written by this role` with masking in the database (tier 1). It used to succeed and drop the value. |
| Nothing, `DEFAULT`, `NULL`, or the column default's own value | The column takes its default, and the rule is not judged. |

The default's own value counts as no write, because PostgREST's `Prefer: missing=default` sends it
for a key a row leaves out. So an admin-only `verified` with `DEFAULT false` is accepted from anyone
when it is left out or sent as `false`, and `verified: true` from a non-admin is refused. A volatile
default (`gen_random_uuid()`, a sequence) never equals a value sent.

UPDATE is unchanged. A field the caller cannot read keeps its stored value whatever is sent, and the
same value sent back is kept; a real change is judged by the write rule and refused with `42501` if
it is not allowed.

What changes for an existing project:

- **Clients that sent a value they could not write** on create, and relied on it being dropped, now
  get an error, unless the value is the column's default. Leave the field out, or send `NULL`.
- **Tier 2 (the `api` views):** the next push rewrites each masked view's write trigger.
- **Tier 1 (`supatype_mask`):** the behaviour comes with the new `supatype/postgres` image; restarting
  Postgres on it is enough.
- **Column privileges:** the push no longer takes `INSERT` away from `authenticated` on a column
  whose write rule reads the row. Until that push, an insert naming such a column is refused.
- **`supatype diff`** no longer refuses a required column without a default whose write rule reads
  the row. It still refuses one whose write rule denies everyone.
- **The service role** is exempt from field rules. When it sends `NULL` for a masked column that has
  a default, tier 2 stores the default and tier 1 stores the `NULL`.
- **A `BEFORE INSERT` trigger** on the table runs after the rules are judged, so a rule does not see
  what such a trigger changes.

## Auth providers in dev and self-host

OAuth providers can now be declared in `supatype.config.ts`. `supatype dev` and
`supatype self-host compose` turn them into the `SUPATYPE_EXTERNAL_<PROVIDER>_*` variables the auth
server reads, with the redirect URI filled in:

```typescript
// docs:no-check (a fragment: the rest of your config stays as it is)
import { defineConfig, env } from "@supatype/cli"

export default defineConfig({
  auth: {
    providers: {
      github: { clientId: "Iv1.0123456789abcdef", secret: env("GITHUB_SECRET") },
    },
  },
})
```

- **Secrets must be `env("NAME")`**, with the value in `.env`. A literal secret is rejected, because
  the config is committed and the compose file names the variable rather than holding the value.
- **The redirect URI defaults** to your public API URL followed by `/auth/v1/callback`. Register the
  same URL with the provider; set `redirectUri` only when the public URL differs.
- **`.env` wins over the config.** A `SUPATYPE_EXTERNAL_<PROVIDER>_*` value already in `.env`
  overrides what the config would write, so a project configured through `.env` alone keeps working.
- **A provider configured only in `.env`** gets no default redirect URI. Set its own
  `SUPATYPE_EXTERNAL_<PROVIDER>_REDIRECT_URI` to `<API URL>/auth/v1/callback`; without it the
  provider sends users back to a path that answers 404.
- `supatype dev` warns when an enabled provider's secret is set nowhere.

## Email confirmation in dev

`auth.email.enableConfirmations: true` in `supatype.config.ts` makes a new email sign-up confirm
its address before it can sign in. Before, `supatype dev` wrote `SUPATYPE_MAILER_AUTOCONFIRM=true`
into `.env` on every start, so a dev stack could not send a confirmation email at all.

- **Nothing changes unless you set it.** Unset, dev still auto-confirms and the self-host compose
  file still falls back to `true`.
- **`.env` now marks the value** with `# supatype:managed` when `supatype dev` writes it. The `true`
  earlier CLIs left there unmarked is treated as theirs and replaced; any other value you wrote
  yourself is kept and wins over the config.
- **The client no longer signs in a sign-up that is waiting for confirmation.** `signUp` returns
  `{ user, session: null }` and stores nothing, as supabase-js does. It used to store an empty
  session (`accessToken: ""`, user id `""`) that looked signed in and survived a reload. The Vue,
  Svelte and Solid `signUp` now return `{ data: { session, user }, error }` like React's, so an app
  can tell the two apart; code that reads only `error` is unaffected.

## Framework bindings and realtime status

- **Vue, Svelte and Solid:** a subscription's status now follows the socket. When signing in or out
  swaps the realtime socket, the status reads `connecting` until the new socket accepts the join,
  where it used to read `connected` throughout. A reconnect that gives up now reads `error`, and the
  error clears when a later reconnect succeeds. Each subscription gets its own channel, so two
  components watching the same table no longer share one.
- `@supatype/client/bindings` is a new subpath the framework bindings use internally. It is not a
  public API; do not import it from application code.

## Rendering rich text

`RichText` in `@supatype/react` and `renderRichText` in `@supatype/common/richtext` now render
what the Lexical editor saves. Before, they expected a node shape no editor writes: bold, italic
and code were lost (Lexical stores formatting as a bit number), numbered and check lists came out
as bullets, quotes, line breaks and autolinks vanished, and handing them the saved editor state
(`{ root }`), which is what a `RichText` column holds, rendered nothing.

- **Every node the editor saves is rendered:** paragraphs, headings `h1` to `h6`, quotes, bullet,
  numbered (with `start`) and check lists, nested lists, links and autolinks, line breaks, tabs,
  code blocks and horizontal rules, with alignment, indent and direction. Every text format bit
  is rendered: bold, italic, strikethrough, underline, code, subscript, superscript, highlight,
  and the lowercase, uppercase and capitalize transforms. Inline `style` strings on text are not.
- **`content` takes the column value as it is:** the editor state, its root node, or a list of
  nodes. Drop any code that dug out `.root` or cast the value to fit; `content={post.body.en}`
  works.
- **Links are checked.** A link is only rendered for `http`, `https`, `mailto`, `tel` and `sms`
  URLs or relative ones; anything else (`javascript:`, `data:`, `vbscript:`) renders its text
  without a link. `target="_blank"` always gets `rel="noopener noreferrer"`.
- **`RichText` builds React elements** instead of setting `dangerouslySetInnerHTML`. The props are
  unchanged.
- **`RichTextNode` is now Lexical's serialized node** (`SerializedLexicalNode` from
  `@supatype/types/lexical`). The old hand-written union and the node types only it had
  (`blockquote`, `callout`, `code-tabs`, `cta`, `embed`, `image`, a `list` with
  `listType: "ordered" | "unordered"`, text `format` as an object) are gone: no editor saves
  them. A node type the renderer does not know renders its text rather than nothing.

## Blocks keep their fields under `data`

A `Blocks` entry is `{ "type": "hero", "data": { "heading": { "en": "Hi" } } }`: the block's name
under `type` and its fields under `data`. That is what Studio's block editor has always stored and
what both generated files say, but `Block` in `@supatype/types` described the fields beside `type`
(`{ type: "hero"; heading: ... }`). Code typed from it, and seeds written to match it, disagreed
with every page saved in Studio: a renderer reading `entry.heading` found nothing and showed its
fallback.

- **`Block<"hero", { heading: Localized<string> }>`** is now `{ type: "hero"; data: { heading:
  Record<string, string> }; meta? }`. The fields under `data` read the way a model's row reads them:
  a `Localized` field is the locale map, an `Optional` one may be absent or null.
- **Renderers** switch on `entry.type` and read `entry.data`. The generated `TableRow<"page">["body"]`
  is the union of the declared blocks, so a switch on `type` narrows `data` to that block's fields.
- **Seeds** write `{ type, data }`. A field inside a block is not a column, so no trigger turns a
  plain string into rich text there: write Lexical state.
- **`Blocks<PageBlock>`** with `type PageBlock = HeroBlock | ProseBlock` now declares those blocks.
  It used to declare none, so Studio offered no block to add; push once to give Studio the list.
- **An array inside a block** (`counts: Int[]`) is accepted by the engine and typed by element. A
  schema with one used to be refused.

**Changing a `JSON` field to `Blocks`** converts what the column holds: each object in an array
becomes its own entry of the field's first block, a lone object becomes one entry, `[]` stays `[]`,
and entries already shaped `{ type, data }` are kept. It used to put the whole array in one entry
under `data.value`, and turn `[]` into one empty block. A value that is not an object (a string, a
number, or an array holding one) has no fields to put under `data`, so the push is refused, naming
the column, and no row changes: change or remove those values, then push again.

### Moving rows saved in the old shape

`supatype push` moves rows written in the flat shape (`{ "type": "hero", "heading": "Hi" }`) for
you, and so does `supatype dev`, which pushes. **Push before anyone opens those records in
Studio.** Studio reads a block's fields from `data` only, so a flat entry opens with every field
empty. Editing it and saving gives the entry a `data` that holds only what was typed and leaves
the old text beside it, where no renderer reads it, and neither the push nor the script below
touches an entry that already has `data`. To list the entries that went through that, and move
their text by hand:

```sql
SELECT p.id, e FROM page p, jsonb_array_elements(p.body) AS e
 WHERE e ? 'data' AND e - 'type' - 'data' - 'meta' <> '{}';
```

Putting the fields under `data` is not enough on its own, because the fields under `data` must
also have the shape a model's row gives them. Each field of a block is one of three cases:

- **A plain field** (`string`, `Int`, `Boolean`, an object such as a button) moves under `data`
  unchanged. `meta` stays beside `type` and `data`.
- **A `Localized` field** becomes a locale map. A flat row holds one value, so put it under the
  project's `defaultLocale` (the second argument of `LocaleConfig`): `"Hi"` becomes `{ "en": "Hi" }`.
- **A `RichText` field** becomes Lexical editor state, `{ "root": { ... } }`, which is what Studio's
  editor saves and the renderer reads. A plain string becomes one paragraph holding that text. A
  `Localized<RichText>` field is both: `{ "en": { "root": { ... } } }`.

#### What the push does

For each `Blocks` column the schema declares, in the live table and in every snapshot of a model
with `versions`, the push finds the entries that are objects with no `data` and name a block the
column declares, and rewrites each as `{ type, data, meta? }` by the three cases above, using the
schema's block definitions and its `defaultLocale`. A `Localized` value is kept when it is already
a locale map (an object keyed only by the schema's locales), and a `Localized<Blocks>` column has
each locale's array moved. It runs in the push's own transaction, after the push's other changes.

- **`supatype diff` shows what is pending**, as a warning such as `Will convert 6 block entries in
  page.body (2 version rows) to the 0.7.0 shape { type, data }.` The push then reports `Converted 6
  block entries in page.body (2 version rows)`, and the migration history records the statements
  and that line beside them.
- **A second push changes nothing.** An entry that already has `data` is kept, a row with nothing
  to move is not rewritten, and a push with nothing to move is up to date. Finding out costs one
  read-only query per `Blocks` column.
- **Nothing it cannot read is changed.** An entry that is not an object, one naming a block the
  schema no longer declares, and one with `data` and fields beside it are left as they are, and
  the push warns with how many there are in which column rather than failing.
- **A column this push creates, renames, retypes or drops** is moved by the next push.
- **The live row is updated like any other write**, so `updated_at` moves and a
  `versions: { drafts: false }` model records one snapshot per row, already in the new shape. The
  snapshots are updated with the snapshot table's guard trigger off for that one statement, and it
  is on again before the push commits. `supatype rollback` does not move entries back.

#### Moving them by hand

The script below makes the same move without a push: for a database you cannot push to, or to move
the rows before you upgrade. For a block entry `e` (one element of the column's array) and a field
`<field>`, each case reads:

```sql
-- A plain field: the whole entry minus its name and meta (put a meta back beside data).
jsonb_build_object('type', e->'type', 'data', e - 'type' - 'meta')

-- A Localized field: a plain value under the default locale. A map, or null, is kept.
CASE WHEN jsonb_typeof(e->'<field>') = 'string'
     THEN jsonb_build_object('<defaultLocale>', e->'<field>') ELSE e->'<field>' END

-- A RichText field: a plain string as one paragraph of Lexical state.
jsonb_build_object('root', jsonb_build_object(
  'type', 'root', 'version', 1, 'direction', NULL, 'format', '', 'indent', 0,
  'children', jsonb_build_array(jsonb_build_object(
    'type', 'paragraph', 'version', 1, 'direction', NULL, 'format', '', 'indent', 0,
    'children', jsonb_build_array(jsonb_build_object(
      'type', 'text', 'version', 1, 'text', e->>'<field>', 'format', 0, 'detail', 0,
      'mode', 'normal', 'style', ''))))))
```

**On a model with `versions`, move the snapshots too.** Each row of `<table>_versions` holds a
whole copy of the record in its `data` column, the Blocks column included. Studio edits a draft
from the newest snapshot, `publish` copies a snapshot into the live row, and `restore_version`
turns an old one into a new draft, so a snapshot left flat puts the flat shape back the next time
any of them runs. Every snapshot needs the same move, not only the newest. The snapshot table's
guard trigger keeps a version's `data` from changing: an `UPDATE` reports success and changes
nothing, so the script turns that table's triggers off for its one statement and back on before
it commits. On a `versions: { drafts: false }` model the `UPDATE` of the table also records one new
snapshot per row it changes, already in the new shape.

Run it in `psql` as the database superuser, which bypasses the model table's row level security
and may turn the triggers off. On a native stack, `supatype pg psql` and then `\i move-blocks.sql`.
On the Docker stack, with `.env`'s `POSTGRES_PASSWORD` and `POSTGRES_DB`:

```sh
docker exec -i -e PGPASSWORD="$POSTGRES_PASSWORD" supatype-<project>-db-1 \
  psql -v ON_ERROR_STOP=1 -U supatype_admin -d "$POSTGRES_DB" < move-blocks.sql
```

The `ALTER TABLE` locks the snapshot table until `COMMIT`, so run it while nobody is editing.

The whole script, for kitchen-sink's `Page`, whose `body` is `Blocks<HeroBlock | ProseBlock |
SpeakerGridBlock>` with `heading` and `subheading` localized strings and `body` a
`Localized<RichText>`. For your own schema, change the locale, the `WHEN` lines (one per block
that has a `Localized` or `RichText` field) and the table and column names in the two `UPDATE`s;
drop the second `UPDATE` and its `ALTER TABLE` lines on a model without `versions`. It runs
in one transaction and can be run again: an entry that already has `data` is kept as it is.

```sql
BEGIN;

-- The project's defaultLocale (LocaleConfig<[...], "en">).
CREATE FUNCTION pg_temp.locale() RETURNS text LANGUAGE sql AS $$ SELECT 'en' $$;

-- Localized<string>: a plain string becomes { "<locale>": text }. A locale map, or null, is kept.
CREATE FUNCTION pg_temp.localized(v jsonb) RETURNS jsonb LANGUAGE sql AS $$
  SELECT CASE WHEN jsonb_typeof(v) = 'string'
              THEN jsonb_build_object(pg_temp.locale(), v) ELSE v END
$$;

-- RichText: a plain string becomes one paragraph of Lexical state. Editor state, or null, is kept.
CREATE FUNCTION pg_temp.rich(v jsonb) RETURNS jsonb LANGUAGE sql AS $$
  SELECT CASE WHEN jsonb_typeof(v) <> 'string' THEN v ELSE jsonb_build_object('root', jsonb_build_object(
    'type', 'root', 'version', 1, 'direction', NULL, 'format', '', 'indent', 0,
    'children', jsonb_build_array(jsonb_build_object(
      'type', 'paragraph', 'version', 1, 'direction', NULL, 'format', '', 'indent', 0,
      'children', jsonb_build_array(jsonb_build_object(
        'type', 'text', 'version', 1, 'text', v #>> '{}', 'format', 0, 'detail', 0,
        'mode', 'normal', 'style', '')))))) END
$$;

-- Localized<RichText>: a string or editor state goes under the locale, and each value of a locale
-- map becomes editor state.
CREATE FUNCTION pg_temp.localized_rich(v jsonb) RETURNS jsonb LANGUAGE sql AS $$
  SELECT CASE
    WHEN jsonb_typeof(v) = 'string' OR (jsonb_typeof(v) = 'object' AND v ? 'root')
      THEN jsonb_build_object(pg_temp.locale(), pg_temp.rich(v))
    WHEN jsonb_typeof(v) = 'object'
      THEN (SELECT jsonb_object_agg(l, pg_temp.rich(t)) FROM jsonb_each(v) AS m(l, t))
    ELSE v END
$$;

-- A block's fields, each converted by the list it is named in. A field in no list is kept as it is.
CREATE FUNCTION pg_temp.fields(d jsonb, localized text[], rich text[], localized_rich text[])
  RETURNS jsonb LANGUAGE sql AS $$
  SELECT COALESCE(jsonb_object_agg(k, CASE
    WHEN k = ANY (localized) THEN pg_temp.localized(v)
    WHEN k = ANY (rich) THEN pg_temp.rich(v)
    WHEN k = ANY (localized_rich) THEN pg_temp.localized_rich(v)
    ELSE v END), '{}')
  FROM jsonb_each(d) AS f(k, v)
$$;

-- One entry as { type, data, meta? }. An entry that already has `data` is kept as it is.
CREATE FUNCTION pg_temp.block(e jsonb) RETURNS jsonb LANGUAGE sql AS $$
  SELECT CASE WHEN jsonb_typeof(e) <> 'object' OR e ? 'data' THEN e ELSE
    jsonb_build_object('type', e->'type', 'data', CASE e->>'type'
      -- One WHEN per block that has a Localized or RichText field:
      --   its Localized fields, its RichText fields, its Localized<RichText> fields.
      WHEN 'hero'        THEN pg_temp.fields(e - 'type' - 'meta', '{heading,subheading}', '{}', '{}')
      WHEN 'prose'       THEN pg_temp.fields(e - 'type' - 'meta', '{}', '{}', '{body}')
      WHEN 'speakerGrid' THEN pg_temp.fields(e - 'type' - 'meta', '{heading}', '{}', '{}')
      ELSE e - 'type' - 'meta' END)
    || CASE WHEN e ? 'meta' THEN jsonb_build_object('meta', e->'meta') ELSE '{}' END
  END
$$;

-- A Blocks value: each entry of the array moved, or each locale's array on a Localized<Blocks>.
CREATE FUNCTION pg_temp.blocks(b jsonb) RETURNS jsonb LANGUAGE sql AS $$
  SELECT CASE jsonb_typeof(b)
    WHEN 'array' THEN (SELECT COALESCE(jsonb_agg(pg_temp.block(e) ORDER BY n), '[]')
                         FROM jsonb_array_elements(b) WITH ORDINALITY AS t(e, n))
    WHEN 'object' THEN (SELECT jsonb_object_agg(l, pg_temp.blocks(a)) FROM jsonb_each(b) AS m(l, a))
    ELSE b END
$$;

UPDATE page SET body = pg_temp.blocks(body)
 WHERE body IS DISTINCT FROM pg_temp.blocks(body);

-- Only for a model with `versions`: every snapshot that holds the column. The guard trigger keeps
-- a version's data from changing, so it is off for this statement and back on before COMMIT.
ALTER TABLE page_versions DISABLE TRIGGER USER;
UPDATE page_versions SET data = jsonb_set(data, '{body}', pg_temp.blocks(data->'body'))
 WHERE data ? 'body' AND data->'body' IS DISTINCT FROM pg_temp.blocks(data->'body');
ALTER TABLE page_versions ENABLE TRIGGER USER;

COMMIT;
```

A `prose` entry stored as `{ "type": "prose", "body": "Two days of talks." }` comes out as:

```json
{ "type": "prose", "data": { "body": { "en": { "root": {
  "type": "root", "version": 1, "direction": null, "format": "", "indent": 0,
  "children": [{ "type": "paragraph", "version": 1, "direction": null, "format": "", "indent": 0,
    "children": [{ "type": "text", "version": 1, "text": "Two days of talks.", "format": 0,
      "detail": 0, "mode": "normal", "style": "" }] }] } } } } }
```

and `{ "type": "hero", "heading": "Kitchen Sink Conference" }` as
`{ "type": "hero", "data": { "heading": { "en": "Kitchen Sink Conference" } } }`, the shapes
`examples/kitchen-sink/seed.ts` writes.

## Extensions move to the extensions schema

A push now creates the extensions a schema needs (`postgis` for `Geo` and `GeoPoint`, `vector` for
`Vector<N>`, `unaccent` for slugs, `pgcrypto`) in the `extensions` schema, as Supabase does, instead
of `public`. In `public`, PostGIS and pgvector added about 940 functions, about 330 of which the API
served as `/rest/v1/rpc/*` endpoints and listed in a 328 KB OpenAPI document. PostgREST 14 lists
those functions with a query that is slow while the catalog statistics are older than the
extension, so `GET /rest/v1/` timed out for 30 to 60 seconds after the push that created them.

What you get:

- `Geo`, `GeoPoint` and `Vector` columns read, write and filter through REST and GraphQL as
  before. PostgREST resolves their types and operators through its extra search path, which is
  `public,extensions` (or `api,extensions` with field masking in views) on every tier.
- The extensions' own functions are no longer API endpoints: `/rest/v1/rpc/st_distance` answers
  404. To call one from the API, write a SQL function of your own in `public` that calls it, and
  call that with `rpc()`.
- A model index can name its method: `{ fields: ["location"], using: "gist" }` for a `Geo` or
  `GeoPoint` field, `{ fields: ["embedding"], using: "hnsw" }` for a `Vector` field. An `hnsw`
  index uses cosine distance (`vector_cosine_ops`); add `distance: "l2"` or
  `distance: "innerProduct"` for the other two. A query ordered by a different distance than its
  index's does not use the index. `hnsw` indexes used to fail to push, because pgvector needs the
  operator class named.

**Existing projects.** The first push after you upgrade moves `vector`, `unaccent` and `pgcrypto`
out of `public` with `ALTER EXTENSION ... SET SCHEMA extensions`. Columns, indexes and rows are not
touched: a column records its type by OID, not by name. The move is listed in the plan as a
cautious change, so `supatype push` asks before applying it (`--yes` agrees up front) and
`supatype dev` applies it as it applies other cautious changes. It is recorded in the migration
history, and `supatype rollback` moves the extensions back. SQL of your own that qualifies one of
their objects with `public.` (`public.vector`, `public.unaccent(...)`) has to drop the prefix or use
`extensions.`, and a database role with its own `search_path` needs `extensions` on it.

**PostGIS stays where it is.** `ALTER EXTENSION postgis SET SCHEMA` is not supported, so a push
leaves PostGIS in `public`, says so in a warning on each push, and everything keeps working. To
move it, reload the PostGIS columns. This drops and re-adds every `geography` and `geometry`
column, so do it in a maintenance window with writes stopped, after a backup. On self-host,
`docker exec <db container> pg_dump -U supatype_admin -d <database> -Fc > backup.dump`
(`docker ps` shows the container name; the database is `POSTGRES_DB`). Elsewhere, run `pg_dump`
against your connection string. Run the SQL as the database's admin role
(`supatype_admin` on `supatype/postgres`):

1. List the columns to keep:

   ```sql
   SELECT table_schema, table_name, column_name
     FROM information_schema.columns
    WHERE udt_name IN ('geography', 'geometry');
   ```

2. Copy each one aside with its table's primary key, as text (the hex form reads back exactly),
   then replace the extension. Repeat the `CREATE TABLE` for every column the query listed. The
   `DROP` also takes the columns' indexes, any view or policy that uses them and the
   `spatial_ref_sys` table; copy any rows you added to `spatial_ref_sys` yourself, and drop
   `postgis_topology` or `postgis_raster` first if you installed them.

   ```sql
   CREATE SCHEMA postgis_move;
   CREATE TABLE postgis_move.places AS SELECT id, point::text AS point FROM public.places;
   DROP EXTENSION postgis CASCADE;
   CREATE EXTENSION postgis WITH SCHEMA extensions;
   ```

3. Push. The push adds the columns and their indexes back, empty: `supatype push`.

4. Put the values back, and drop the copies:

   ```sql
   UPDATE public.places AS t SET point = m.point::extensions.geography
     FROM postgis_move.places AS m WHERE t.id = m.id;
   DROP SCHEMA postgis_move CASCADE;
   ```

5. Push again. It reports the schema up to date, and the warning about PostGIS is gone.

## Functions and the database

Edge functions on self-host now run on their own network with only the gateway and the Supatype
server, so a function can no longer reach the database, storage or other internal services
directly. Call them through the API.

Direct database access is an opt-in: set `SUPATYPE_FUNCTIONS_DB_URL` to a connection string for
the stack's `db` and re-render compose (`supatype self-host compose up -d`); functions receive it
as `ctx.dbUrl`. It connects as whatever role the URL names: row rules and field masking apply for that
role, and a superuser or `BYPASSRLS` role skips both. Use a least-privilege login role, never the admin URL. See
[the functions worker README](https://github.com/supatype/supatype/blob/main/packages/functions-worker/README.md).

## Native Postgres checks passwords

- `supatype dev` with `provider: "native"` (and `supatype pg start`) used to initialise Postgres
  with `--auth trust`, so any local process could connect as any role, the superuser included,
  with any password or none. New data directories use `scram-sha-256` for local and host
  connections, with `.env`'s `POSTGRES_PASSWORD` for the superuser and `AUTHENTICATOR_PASSWORD`
  for PostgREST's role. Either is generated and written to `.env` when missing.
- **Nothing to do for an existing native data directory.** The first start under 0.7.0 gives the
  superuser `.env`'s password, rewrites `pg_hba.conf` from `trust` to `scram-sha-256`, and says
  so: "This Postgres trusted every local connection; it now checks passwords."
- Tools that connected without a password now need `.env`'s `POSTGRES_PASSWORD` (for `psql`,
  `PGPASSWORD`). `supatype pg psql` passes it for you.

## Client changes

- **Writes take every filter.** `update()` and `delete()` accept the same filters as `select()`
  (`gt`, `like`, `or`, `is`, `match` and the rest), so a ranged or patterned write no longer needs
  the ids read first. `delete().select()` now returns the deleted rows.
- **Arrays in `contains` and `containedBy`.** An array is sent as a Postgres array literal, so
  filtering an array column works; a string is sent as written (range types), anything else as
  JSON (`jsonb`). `in()` quotes values that hold a comma or parenthesis.
- **`count` is `null` unless you asked for one** (`count: "exact"` and the others). It used to be
  `NaN` on every ordinary query.
- **Timeouts and retries.** The configured `timeout` now covers every request, tables, auth and
  storage included. Only `GET` and `HEAD` requests (and storage reads sent as `POST`, such as
  `list` and signed URLs) are retried. Writes, sign-in, uploads and `rpc`, `graphql` and
  `functions.invoke` calls are sent once, because a request that failed in flight may already
  have been applied; pass `idempotent: true` to `rpc`, `graphql` or `functions.invoke` for a
  call that is safe to repeat.
- **Auth errors keep their code.** Every auth call's `error.code` now carries the auth server's
  code (`invalid_credentials`, `weak_password`, `otp_expired` and the rest). `updateUser` emits
  `USER_UPDATED` and updates the session's user; a session from a recovery link emits
  `PASSWORD_RECOVERY` after `SIGNED_IN`.
- **Error codes follow PostgREST 14:** an expired token is `PGRST303`, a missing table
  `PGRST205`, a database error arrives under its own SQLSTATE (`23505`, `42501`), and `.single()`
  without exactly one row answers `PGRST116` on reads and writes alike. Code that compared
  against the old constants should use the client's error code constants.
- **`headers` may be a function**, called for each request.
- **An update of a model with drafts saves a draft.** `update()` on a `versions: { drafts: true }`
  model, through the generated client, saves a new draft of each matched record and leaves the live
  rows alone until a version is published; pass `{ publish: true }` to publish in the same call. The
  database now refuses a direct `UPDATE` of such a table by `anon` and `authenticated` (a raw
  `PATCH` or a GraphQL update mutation) with `42501`, naming drafts and `publish`. Code that edited
  a drafts model expecting the change to go live at once should pass `{ publish: true }`, or write
  as the service role.

## GraphQL relation fields use your schema's names

GraphQL used to name a relation after the tables it joins, whatever the schema called it, so
`talks: HasMany<Talk>` on `Speaker` was `talkCollection` in GraphQL, and a query for `talks`
failed with `Unknown field "talks" on type "speaker"`. The engine now names each end of a
relation as the schema does:

- **The reverse side** (the far model's `hasMany` or `hasOne`) takes that field's name:
  `talkCollection` becomes `talks`. A collection is still a connection (`edges { node }`).
- **The forward side** (the model holding the key) takes the `RelatedTo` field's name, exactly
  as declared. A field declared `authorId` is now `authorId` in GraphQL too, rather than the
  name pg_graphql made up from the table or the key column.

**Applied on your next push.** Every push writes the names, one with nothing else to change
included, so an existing project picks them up from its next `supatype push` with no schema
change. Once written, a push leaves them alone.

**Some ends keep the default name:**

- an end the schema does not name;
- an ambiguous reverse: two keys to the same model, with an inverse that names neither column,
  so the name could land on the wrong key;
- a name that is already a column of its table, where the field would clash;
- on a view (tier 2), a `hasOne` reverse, which a view can only serve as a collection.

Queries that use the old names stop working after the push. Before:

```graphql
query {
  speakerCollection {
    edges { node { name talkCollection { edges { node { title } } } } }
  }
}
```

After:

```graphql
query {
  speakerCollection {
    edges { node { name talks { edges { node { title } } } } }
  }
}
```

A forward field changes wherever pg_graphql's own name was not the `RelatedTo` name. For a
`Post` declaring `authorId: RelatedTo<User>`, select the author by the declared name:

```graphql
query { postCollection { edges { node { title authorId { name } } } } }
```

If a query still asks for the old name, GraphQL answers `Unknown field` with that name, which is
the field to rename.

REST is unaffected: `select()` embeds are named as before.

## PostgREST 14

Every stack now runs PostgREST 14.18 (compose and native dev used 12.2.x).

- **The JWT secret must be at least 32 characters.** PostgREST 13 and later refuse a shorter one at
  startup, so `supatype dev` and `supatype self-host compose up` now stop first and say how to make
  a longer one and re-sign the keys. Secrets the CLI generates already pass. If yours is shorter,
  replace `JWT_SECRET` in `.env` (for example `openssl rand -base64 48`) and run
  `supatype keys --write --force` to re-sign `ANON_KEY` and `SERVICE_ROLE_KEY`.
- **An update or delete filtered with `or()` or `and()`, with a `select` that leaves out the
  filtered column, now works.** On 12.x it answered "column ... does not exist" and rolled back.
- **REST before the first push answers `503` (`PGRST002`):** PostgREST will not serve until the
  schemas it exposes exist. A push to a compose or self-host stack now waits, up to 40 seconds,
  until REST answers, printing one line while it does.

## Studio roles

Studio has one role set on both hosts: **owner, admin, developer, editor, billing and viewer**.
Self-host projects use admin, developer, editor and viewer; owner and billing are Supatype Cloud
organisation roles. On Cloud, the organisation role `member` is now `developer`. Existing
members and invitations are migrated; scripts that send `role: "member"` must send `developer`.

| Role | What it may do |
|---|---|
| owner | Everything, including the organisation itself |
| admin | Everything in the project: members, keys, domains, settings, elevated access |
| developer | Everything an admin may do except grant Studio roles, change organisation settings or delete the project |
| editor | Read and write content |
| billing | Billing and usage only (Cloud) |
| viewer | Read content and the schema, and read logs; changes nothing |

- **Organisation roles apply to every project** in the organisation. A per-project role can only
  narrow what the organisation role gives, never widen it, and an owner is never narrowed.
- **Whose identity Studio acts as.** Owners, admins and developers act elevated by default.
  Editors and viewers act in Studio mode: the app's row rules are skipped, and field rules still
  apply, so masked columns stay masked. See
  [Full access and Studio mode](https://supatype.com/docs/studio-roles#modes), and
  [Send as](https://supatype.com/docs/studio-roles#send-as) to see data as an app user would.
- **Linking your Cloud login to a project user.** On Cloud, a member acting as themselves acts as
  their linked project user. Studio asks a member with no link to sign in once with their login
  for the project; that sign-in is the proof, and the link is stored. A member with no link is
  refused project data rather than shown everything.
- **The SQL editor and Database write controls are for owners, admins and developers.** The SQL
  editor signs in as `supatype_sql_editor`, a non-superuser member of the database owner, so row
  level security does not apply to it. Studio hides the Database screens' create, drop and policy
  controls from other roles; viewers still read the Database views, policies and migration history
  through a read-only metadata catalogue.
- **Sessions** in the Users view are listed and revoked through the auth admin API.
- **`STUDIO_OPEN_DEV` is gone.** Earlier CLIs wrote it into the dev compose file, and with it the
  server's Studio proxy answered unauthenticated requests as the service role. The CLI no longer
  writes it, and the server ignores it and logs a warning if it is still set. Studio in dev is
  unchanged: it asks for an admin sign-in, as it always did. If you have no admin yet, create one
  with `supatype admin create-user`. Scripts that called `/studio/proxy` without a session must
  sign in, or call the API with the service role key directly.

## The SQL editor's connection

Studio's SQL editor no longer runs as a superuser. It signs in as `supatype_sql_editor` with the
password in `SUPATYPE_SQL_EDITOR_PASSWORD` (see
[what each role can do](https://supatype.com/docs/studio-roles#matrix)).

- `supatype init` generates the password, and `supatype dev` writes one to `.env` when it is
  missing.
- The self-host compose file requires it. Without it, `supatype self-host compose up` stops before
  any container starts. Add `SUPATYPE_SQL_EDITOR_PASSWORD` to `.env` before you run it, made with
  `openssl rand -hex 24`. 0.7.0 does not encode these passwords (this one, `AUTHENTICATOR_PASSWORD`
  and `POSTGRES_PASSWORD`) when it puts them in connection URLs, so a character such as `/` would
  break the URL.

## Allowed origins (CORS)

Outside dev mode, the gateway now decides CORS for every service behind it. 0.6.0 allowed every
origin on a production server unless you set a list.

- **Allowed by default:** the origin of `SITE_URL`, plus the origins in `api.corsOrigins` in
  `supatype.config.ts` and in `SUPATYPE_CORS_ALLOW_ORIGINS` in `.env`.
- **Studio's Settings > CORS page** lets owners, admins and developers save a list, kept in the database, which
  replaces the default until it is reset. The site URL stays allowed whatever is saved.
- **`*`** allows every origin, and only when you write it. Any other origin's preflight is refused
  with `403`.
- `supatype dev` is unchanged.
- On Supatype Cloud, `api.corsOrigins` is not used: set the list on Studio's Settings > CORS page.

If your app is served from an origin other than `SITE_URL`, add it to `api.corsOrigins` before you
upgrade a production server.

## Foreign keys and recreated columns

- **`onUpdate` on a relation is honoured.** It used to be ignored, and every foreign key was
  `ON UPDATE CASCADE`. Left out, it is still `CASCADE`, so existing projects see no change.
- **A column the push drops and adds again keeps its dependents.** Every index, constraint, trigger,
  policy and view on it is dropped first and made again from its own definition, enabled state
  included. A view or object in another schema that is not Supatype's makes the push refuse before
  any change, naming each one.

## Auth server

- **Email templates saved from Studio are kept in the database** and survive restarts and replicas;
  a saved template wins over `SUPATYPE_MAILER_TEMPLATES_*`. Studio shows when a saved edit is in
  force and can reset it to the configured or built-in template.
- **GraphQL runs as the caller,** so row level security applies to it on every host.
- **Custom OAuth providers' callbacks live under `/auth/v1`**, like the built-in providers'. If you registered a custom provider's callback as `<API URL>/callback`, register
  `<API URL>/auth/v1/callback` with the provider instead.
- Studio's auth Configuration page is read-only and shows where each setting comes from.

## CLI

- **A config with no `provider` line now runs Docker.** `init` has always written
  `provider: "docker"`, but a config without the line (and without `database.provider`) used to
  run the native stack. It now runs the Docker Compose stack, the same as a scaffolded project. To
  keep the native stack, add `provider: "native"` to `supatype.config.ts`.
- **`versions.postgres` now pins the image it names, and the cache follows that image.** An
  exact `"X.Y.Z"` (or `"vX.Y.Z"`) runs `supatype/postgres:X.Y.Z`; if that tag is not published
  (or cannot be checked and is not on the machine), the CLI warns, naming the pin, and runs
  `X-latest` instead. `"X"` or `"X.Y"` runs `X-latest`, never an old `X.Y` tag. A `-latest` pin and
  `database.image` run as written. Without an explicit `cache.provider`, the response cache and
  Kong's certificates live in pg_keyspace inside Postgres when the image run is an `X-latest` or an
  exact version from 17.2.9 (the first whose entrypoint honours `SUPATYPE_KEYSPACE_ENABLED`), and
  in a Valkey sidecar for an exact version before it, a custom `database.image`, or
  `database.external`. So a `"17"` or `"17.2"` pin no longer starts Valkey. On the native provider
  a pin no longer decides the cache either: pg_keyspace is used whenever the downloaded Postgres
  archive carries the library and its RESP port answers, and the Valkey sidecar otherwise (an
  explicit `cache.provider` and `database.external` still decide as before).
- **The bundled database runs as `supatype_admin`.** `supatype dev` and
  `supatype self-host compose up` now refuse to start when `POSTGRES_USER` (in the shell or `.env`)
  names any other user, such as `postgres`. Set `POSTGRES_USER=supatype_admin` in `.env`, and the
  same user in `DATABASE_URL`. If the data volume was created as the old user, create the role
  first (connected as the old user:
  `CREATE ROLE supatype_admin WITH SUPERUSER LOGIN PASSWORD '<POSTGRES_PASSWORD>'`), or start from
  an empty database with `supatype dev --reset-db`. An external database
  (`database.external.url`) is not checked.
- **Refusing a drift restore now exits 1.** Answering no used to exit 0, so a script could not
  tell it from a successful push.
- **Every image is the one the CLI release was tested with, never `:latest`.** Studio, storage,
  realtime, functions-worker and the control plane run at the CLI's own version, and the engine,
  server and Postgres at the releases pinned for that CLI, so a stack no longer drifts as Docker
  Hub moves, and an old local `:latest` is never what runs. Native `supatype dev` downloads the
  same engine, server and Postgres versions. Upgrading the CLI moves them: install it, then run
  `supatype update` (or `supatype self-host compose up -d`) to pull the new tags. To run another
  image, set its `SUPATYPE_*_IMAGE` in `.env` (for example
  `SUPATYPE_SERVER_IMAGE=supatype/server:v2.3.0`), or pin `versions.engine`, `versions.server` or
  `versions.postgres` in `supatype.config.ts`; both win over the release's pins.
- **`--project-name` or `SUPATYPE_PROJECT_NAME`** renames the project for one run (its compose
  project, database and state directory follow) without changing any file.
- **`supatype self-host compose restart <service>`** recreates one service with the current config
  and `.env`. The generated compose file names its folders by absolute path and its compose
  project by name, so a hand-run `docker compose -f .supatype/self-host/docker-compose.yml` reaches
  the same stack.
- **The compose file follows the stack's mode:** dev while a `supatype dev` session holds the
  project, otherwise the mode the running server is in, otherwise standalone. A push to a stack
  started with `self-host compose up` no longer recreates it in dev mode. A dev lock left by a
  killed `supatype dev` is ignored.
- **`supatype dev` stops when the process that started it exits**, as it does on Ctrl+C, so a killed
  script or a cancelled CI job leaves nothing running. To leave a stack running with nothing
  attached, use `supatype self-host compose up -d`.
- **The engine's licence** is saved beside a downloaded engine, and the CLI prints once:
  `[supatype] Supatype engine is licensed under BUSL-1.1; see <path>`.

## Supatype Cloud

- **Realtime is on for every plan,** Free included, each at its plan's connection limit.
- **Plan limits come from one source.** The pricing page, Studio and the control plane read the same
  definitions, and limits are enforced by the organisation's plan, counted across the organisation.
- **Three environments** (production, staging and preview) on every paid plan.
- **Resetting an environment's database password** now changes it everywhere it is held and ends
  the old sessions.

## Configuration checks

- Schema names in `schema.pg_schema` and `schema.api_schemas` must be plain identifiers
  (`^[a-z_][a-z0-9_]*$`, at most 63 bytes). The CLI refuses others when it reads the config.
- `doctor --rebaseline` takes `--accept-access-drift` (renamed); `--overwrite-drift` is for
  `push` only.
- Generated rules read the JWT through `_supatype.jwt_*` functions. A custom database role that
  runs queries needs `USAGE` on schema `_supatype`, and hand-written policies should use the same
  readers.
- With field masking in views (tier 2), the views are owned by one role per database
  (`supatype_api_owner_<hash>`). The old shared `supatype_api_owner` role is left in place for you
  to drop once no database uses it.

## Licence

The schema engine is now licensed under the Business Source License 1.1, with an Additional Use
Grant that allows production use except offering a competing hosted service or product, and each
version becomes Apache 2.0 four years after its release. `supatype-engine licence` prints the
terms. The engine's unused `--license <key>` flag is removed; a script that passes it now fails
with an "unexpected argument" error. The CLI, client libraries and services keep their MIT and
Apache 2.0 licences. See the [licensing page](https://supatype.com/licensing).
