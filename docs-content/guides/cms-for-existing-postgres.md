---
title: "Add a CMS to an existing Postgres database"
description: "Point Supatype Studio at tables you already have: check the database, draft a schema, adopt the tables and run the stack, with the gaps on a plain Postgres."
head:
  - tag: title
    content: "A CMS for an existing Postgres database, without moving your data"
---

Supatype can sit on a Postgres database you already run and give its tables an editing UI, an API and access rules. Your rows stay where they are. Supatype does add to the database: its own schemas, roles, triggers and row level security on the tables you hand to it, so try it on a copy first.

These steps were run against a stock `postgres:17` database with two tables, `products` and `reviews`.

## Before you start

- Postgres 17 or later.
- A role that can create roles and schemas.
- A hostname for the database that Docker containers can reach. `localhost` inside a container is that container.
- A backup.

If your application connects as a role that does not own these tables, it will be subject to the new policies and can stop seeing rows. The table owner and superusers are not affected.

## 1. Create the project

```sh
$ npm install -g @supatype/cli
$ supatype init shop-cms
$ cd shop-cms
```

`init` writes the passwords and keys the stack needs to `.env`. Replace `supatype.config.ts`:

```ts title="supatype.config.ts"
import { defineConfig } from "@supatype/cli"

export default defineConfig({
  project: { name: "shop-cms" },
  provider: "docker",
  database: { external: { url: process.env.DATABASE_URL!, realtime: false } },
  server: { mode: "standalone", domain: "localhost" },
  app: { mode: "none" },
  // A plain Postgres has no graphql_public schema, and the REST API will not start if it is listed.
  schema: { api_schemas: ["public", "supatype", "auth"] },
})
```

In `.env`, set `DATABASE_URL` to your database, using the hostname the containers can reach. `realtime: false` is for a server without the `wal2json` plugin.

The commands below run on your machine, so they take `--connection` with an address your machine can reach.

```sh
$ DB="postgres://postgres:password@127.0.0.1:5433/shop"
$ supatype db check --connection "$DB"
$ supatype db check --connection "$DB" --fix --authenticator-password "$AUTHENTICATOR_PASSWORD"
```

`--fix` creates the four API roles. Use the `AUTHENTICATOR_PASSWORD` from `.env`.

## 2. Draft the schema

```sh
$ supatype pull --connection "$DB" --out schema/index.ts
```

The draft is a starting point. For these tables it needed three changes:

- `price numeric(10,2)` was drafted as `string`. **Fix this before you push**, or the push converts the column to text. Use `Decimal<10, 2>`.
- `reviews.product_id` was drafted as a plain `UUID`. Declare the relation with `RelatedTo<>`.
- Every access rule was drafted `Private`. Write the rules you mean.

```ts title="schema/index.ts"
import type { Model, UUID, Timestamp, Optional, Decimal, Int, RelatedTo, Default, Public, Role } from "@supatype/types"

export type Product = Model<{
  id: UUID
  title: string
  description: Optional<string>
  price: Decimal<10, 2>
  stock: Default<Int, 0>
  created_at: Timestamp
}, {
  tableName: "products"
  access: { read: Public; create: Role<"admin">; update: Role<"admin">; delete: Role<"admin"> }
}>

export type Review = Model<{
  id: UUID
  product: RelatedTo<Product, { required: true; onDelete: "cascade" }>
  rating: Int
  body: Optional<string>
}, {
  tableName: "reviews"
  access: { read: Public; create: Role<"admin">; update: Role<"admin">; delete: Role<"admin"> }
}>
```

Read [Access rules](/docs/schema/access-rules) before you make anything `Public`.

## 3. Adopt the tables

A push refuses tables that Supatype did not create. Adopting hands them over:

```sh
$ supatype adopt --connection "$DB"
$ supatype diff --connection "$DB" --sql
$ supatype push --connection "$DB"
```

Read the diff. Look for any `ALTER COLUMN ... TYPE`, `DROP` or `lossy` line. Here it replaced the foreign key with an equivalent one, moved the `pgcrypto` extension to an `extensions` schema, and added policies, grants and triggers. Column types and rows were unchanged.

## 4. Give the service role access

On the `supatype/postgres` image, `service_role` has access to tables in `public` by default. A plain Postgres does not do that, and without it Studio answers `permission denied for table products`. Run this once, as the role that owns the tables:

```sql
GRANT USAGE ON SCHEMA public TO service_role;
GRANT ALL ON ALL TABLES IN SCHEMA public TO service_role;
GRANT ALL ON ALL SEQUENCES IN SCHEMA public TO service_role;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON TABLES TO service_role;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON SEQUENCES TO service_role;
```

`service_role` bypasses row level security, so this covers every table in `public`, including any you did not adopt. Keep the service role key on your server.

## 5. Start the stack and sign in

```sh
$ supatype self-host compose up
$ supatype admin create-user --email you@example.com --connection "$DB"
```

Open `/studio/` on the gateway port in `.env`. Studio lists Products and Reviews with the rows already in them, and the REST API serves them under your rules:

```sh
$ curl "http://localhost:$SUPATYPE_KONG_PORT/rest/v1/products?select=title,price,reviews(rating)" -H "apikey: $ANON_KEY"
[{"title":"Mug","price":9.50,"reviews":[{"rating": 5}]}]
```

## What does not work on a plain Postgres

- **GraphQL.** It needs `pg_graphql` and the `graphql_public` schema, which a stock server does not have.
- **Realtime**, without `wal_level = logical` and the `wal2json` plugin.
- **Webhooks, timed jobs, integrations and content rebuilds.** The server logs that the `integrations` schema does not exist and leaves them off.

The `supatype/postgres` image has all of these. See [Using your own Postgres](/docs/self-hosting/external-database) for the other differences, and [Coming from Supabase](/docs/guides/from-supabase) if that is where the database lives.
