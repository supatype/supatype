---
title: "Coming from Payload"
description: "Move from Payload on Postgres to Supatype: how collections, fields, access control and drafts map, the SQL that copies your rows, and what does not carry over."
head:
  - tag: title
    content: "Payload alternative: migrate from Payload to Supatype on Postgres"
---

Supatype is a TypeScript backend with a built-in CMS, running on Postgres. Moving from Payload means writing each collection as a `Model<>` type, turning access functions into rules that Postgres enforces as row level security, and copying your rows across with SQL. There is no importer: this page shows the steps for a small blog, run against tables that Payload 3.97.0 created.

## What maps to what

| In Payload | In Supatype |
| --- | --- |
| A collection in `payload.config.ts` | A `Model<>` type in `schema/index.ts`. See [Models](/docs/schema#models) |
| `slug` | `tableName` in the model's second argument, or the model name in snake case |
| `required: true` | Every field is required unless it is `Optional<>` |
| `unique: true` | `Unique<T>` |
| `relationship` | `RelatedTo<>`, a foreign key column |
| `relationship` with `hasMany: true` | `ManyToMany<>`, a junction table |
| `array` | `JSON<T>` for plain values, or a related model |
| `blocks` | `Blocks<>`. See [Field types](/docs/schema/fields) |
| Access control functions | `access` rules on the model. See [Access rules](/docs/schema/access-rules) |
| Drafts and versions | `versions: { drafts: true }`. See [Publishing](/docs/schema/publishing) |
| Hooks | Model hooks that run a function. See [Hooks](/docs/schema/hooks) |
| Admin panel | Supatype Studio |
| Local API | `@supatype/client`, or [`@supatype/server`](/docs/server-client) on a server |

## Where access is checked

Payload runs [access control functions](https://payloadcms.com/docs/access-control/overview) in your application, and its [Local API skips them](https://payloadcms.com/docs/local-api/overview) unless you pass `overrideAccess: false`. In the database Payload 3.97.0 created for this guide, no table had row level security turned on.

Supatype writes your rules as Postgres policies, so they apply to every request made with the anon key or a user's session. The `service_role` key bypasses them, so keep it on your server.

## Before and after

This is the Payload config the guide was tested with:

```ts title="payload.config.ts"
collections: [
  { slug: "users", auth: true, fields: [{ name: "name", type: "text" }] },
  {
    slug: "posts",
    versions: { drafts: true },
    access: { read: ({ req }) => (req.user ? true : { _status: { equals: "published" } }) },
    fields: [
      { name: "title", type: "text", required: true },
      { name: "author", type: "relationship", relationTo: "users", required: true },
      { name: "tags", type: "relationship", relationTo: "tags", hasMany: true },
      { name: "links", type: "array", fields: [{ name: "url", type: "text" }] },
    ],
  },
  { slug: "tags", fields: [{ name: "name", type: "text", required: true, unique: true }] },
],
```

And the Supatype schema. `payload_id` keeps each row's old id, so the copy below can link rows up again.

```ts title="schema/index.ts"
import type {
  Model, UUID, Email, Unique, Optional, Default, Int, JSON, SupatypeAuthUserId,
  RelatedTo, ManyToMany, Public, LoggedIn, Owner, OwnerFrom, Any, Eq, Literal, WithTimestamps,
} from "@supatype/types"

export type Author = Model<WithTimestamps<{
  id: UUID
  payload_id: Optional<Unique<Int>>
  user_id: Optional<SupatypeAuthUserId>
  email: Unique<Email>
  name: Optional<string>
}>, {
  access: { read: Owner<"user_id">; update: Owner<"user_id"> }
}>

export type Tag = Model<WithTimestamps<{
  id: UUID
  payload_id: Optional<Unique<Int>>
  name: Unique<string>
}>, {
  access: { read: Public }
}>

export type Post = Model<WithTimestamps<{
  id: UUID
  payload_id: Optional<Unique<Int>>
  title: string
  status: Default<"draft" | "published", "draft">
  links: Optional<JSON<{ url: string }[]>>
  author: RelatedTo<Author, { required: true }>
  tags: ManyToMany<Tag>
}>, {
  access: {
    read: Any<[Eq<"status", Literal<"published">>, LoggedIn]>
    create: LoggedIn
    update: OwnerFrom<"author">
    delete: OwnerFrom<"author">
  }
}>
```

The `read` rule says what the Payload function said: signed-in users see everything, everyone else sees published posts. The `update` rule follows `author` one step, so a signed-in user can change the posts of the author row that holds their id.

## Move the data

Back up the Payload database first. Then create the Supatype tables:

```sh
$ npm install -g @supatype/cli
$ supatype init my-blog
$ cd my-blog
# replace schema/index.ts with the schema above
$ supatype dev
```

Load Payload's tables beside them. Payload's table names are plural (`posts`, `tags`, `users`), so they do not collide with `post`, `tag` and `author`. In another terminal, in the project folder:

```sh
$ pg_dump "$PAYLOAD_DATABASE_URL" --schema=public --no-owner --no-privileges -f payload-dump.sql
$ psql "$(grep '^DATABASE_URL=' .env | cut -d= -f2-)" -f payload-dump.sql
```

`psql` reports that the schema `public` already exists and carries on. The dump holds your users' password hashes, so delete the file when you are done.

In the database this was tested on, the loaded tables had no grants to `anon` or `authenticated`, so the API did not serve them. Check yours before you go further:

```sql
SELECT has_table_privilege('anon', 'public.users', 'select'),
       has_table_privilege('authenticated', 'public.users', 'select');
```

Both should be `f`. Now copy the rows:

```sql title="copy-from-payload.sql"
BEGIN;

INSERT INTO author (payload_id, email, name, created_at, updated_at)
SELECT id, email, name, created_at, updated_at FROM public.users;

INSERT INTO tag (payload_id, name, created_at, updated_at)
SELECT id, name, created_at, updated_at FROM public.tags;

-- A post with no author is left out, because `author` is required in the model.
INSERT INTO post (payload_id, title, status, links, author_id, created_at, updated_at)
SELECT p.id, p.title, p._status::text,
       (SELECT jsonb_agg(jsonb_build_object('url', l.url) ORDER BY l._order)
          FROM public.posts_links l WHERE l._parent_id = p.id),
       a.id, p.created_at, p.updated_at
FROM public.posts p
JOIN author a ON a.payload_id = p.author_id;

INSERT INTO post_tag (post_id, tag_id)
SELECT p.id, t.id
FROM public.posts_rels r
JOIN post p ON p.payload_id = r.parent_id
JOIN tag t ON t.payload_id = r.tags_id
WHERE r.path = 'tags';

COMMIT;
```

Compare row counts, then drop the Payload tables and, once nothing needs them, the `payload_id` fields.

## Users and passwords

Payload 3.97.0 stores passwords as PBKDF2 hashes with a salt. Supatype's auth service has no import for them, so your users set a new password or sign up again. When they have, link each author to their account. Match only confirmed email addresses, or somebody could claim another person's posts by signing up with their address:

```sql
UPDATE author a SET user_id = u.id
FROM auth.users u
WHERE u.email = a.email AND u.email_confirmed_at IS NOT NULL AND a.user_id IS NULL;
```

## Why not adopt Payload's tables in place

`supatype pull` will read a Payload database and draft a schema, but the draft is not a migration. It drafts ids as integers, relations as plain integer columns, and enum and `numeric` columns as `string`, so a push after adopting them would change column types. Payload also keeps changing its own tables while its [push mode](https://payloadcms.com/docs/database/postgres) or migrations run. Copying into new tables avoids both.

## What Supatype does not do

- **Import a Payload project.** You write the schema and the copy script.
- **Keep Payload's version history.** Drafts and versions in `_posts_v` are not read by the script above, and published state is the only thing it copies.
- **Copy uploaded files.** Declare a bucket in the schema and upload the files to it. See [Storage](/docs/storage).
- **Run your Payload hooks, custom endpoints or admin components.** Rewrite hooks as [model hooks](/docs/schema/hooks) or functions.
- **Read localized tables for you.** Payload keeps translated fields in `_locales` tables, which need their own copy step.
- **Accept your access functions.** Rules are types, so a function with arbitrary JavaScript needs rewriting as a rule, a hook or SQL.
