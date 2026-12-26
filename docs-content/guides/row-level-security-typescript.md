---
title: "Row level security in TypeScript"
description: "Write Postgres row level security as TypeScript types, with the exact SQL Supatype generates for each rule and what each caller can do."
head:
  - tag: title
    content: "Postgres RLS in TypeScript, with the SQL it generates"
---

In Supatype you write row level security as TypeScript types on a model, and a push turns each rule into a Postgres policy. The database enforces the policy, so it applies to every REST, GraphQL and client request made with the anon key or a user's session.

This page shows one schema, the SQL it produces, and what happens when different callers use it. The SQL is output from the CLI, and the results come from running it on the `supatype/postgres` image.

## The schema

Anyone reads published posts whose publish time has passed. Authors read and edit their own. An `admin` reads and edits everything and is the only one who deletes.

```ts title="schema/index.ts"
import type {
  Model, UUID, Default, Optional, Timestamp, SupatypeAuthUserId,
  Public, LoggedIn, Owner, Role, Any, All, Eq, Lte, Literal, Now,
} from "@supatype/types"

export type Post = Model<{
  id: UUID
  author_id: SupatypeAuthUserId
  title: string
  body: Optional<string>
  status: Default<"draft" | "published", "draft">
  published_at: Optional<Timestamp>
}, {
  access: {
    read: Any<[
      All<[Eq<"status", Literal<"published">>, Lte<"published_at", Now>]>,
      Owner<"author_id">,
      Role<"admin">,
    ]>
    create: Owner<"author_id">
    update: Any<[Owner<"author_id">, Role<"admin">]>
    delete: Role<"admin">
  }
}>

export type Comment = Model<{
  id: UUID
  author_id: SupatypeAuthUserId
  body: string
}, {
  access: {
    read: Public
    create: All<[LoggedIn, Owner<"author_id">]>
    update: Owner<"author_id">
    delete: Any<[Owner<"author_id">, Role<"admin">]>
  }
}>
```

## The SQL it generates

`supatype push --dry-run` prints the SQL without applying it. These are the statements for `post`, copied from that output. It also prints grants, triggers and policies for Studio, left out here.

```sql
CREATE TABLE IF NOT EXISTS "public"."post" (
    "id" UUID CONSTRAINT "post_pkey" PRIMARY KEY DEFAULT gen_random_uuid(),
    "author_id" UUID NOT NULL DEFAULT _supatype.jwt_uid(),
    "title" TEXT NOT NULL,
    "body" TEXT,
    "status" TEXT NOT NULL CONSTRAINT "post_status_check" CHECK ("status" IN ('draft', 'published')) DEFAULT 'draft',
    "published_at" TIMESTAMPTZ
);

CREATE POLICY "post_delete" ON "public"."post"
FOR DELETE USING (
    (SELECT _supatype.jwt_role()) = 'admin'
  );
CREATE POLICY "post_insert" ON "public"."post"
FOR INSERT WITH CHECK (
    (SELECT _supatype.jwt_uid()) = "author_id"
  );
CREATE POLICY "post_select" ON "public"."post"
FOR SELECT USING (
    ("status" = 'published'
    AND
    "published_at" <= (SELECT now()))
    OR
    (SELECT _supatype.jwt_uid()) = "author_id"
    OR
    (SELECT _supatype.jwt_role()) = 'admin'
  );
CREATE POLICY "post_update" ON "public"."post"
FOR UPDATE USING (
    (SELECT _supatype.jwt_uid()) = "author_id"
    OR
    (SELECT _supatype.jwt_role()) = 'admin'
  ) WITH CHECK (
    (SELECT _supatype.jwt_uid()) = "author_id"
    OR
    (SELECT _supatype.jwt_role()) = 'admin'
  );

ALTER TABLE "public"."post" ENABLE ROW LEVEL SECURITY;
```

Things to notice:

- `_supatype.jwt_uid()` is the signed-in user's id, from the request's token. It is wrapped in `(SELECT ...)` so Postgres evaluates it once per query.
- `jwt_role()` reads `app_metadata.role` first, then the token's `role`. Only the auth server writes `app_metadata`.
- `author_id` defaults to the caller's id, because the `create` rule is `Owner<"author_id">`. A client can leave it out.
- An operation with no rule gets no policy, so it is denied.

## What each caller gets

With one live post, one post scheduled for tomorrow and one draft, all by the same author:

| Caller | Result |
| --- | --- |
| Signed out | Sees the live post only |
| The author | Sees all three |
| Another signed-in user, updating or deleting the live post | `UPDATE 0` and `DELETE 0`: no error, nothing changes |
| Another signed-in user, inserting with the author's id | `new row violates row-level security policy for table "post"` |
| Another signed-in user, inserting without an id | The row is created with their own id |
| A user whose `app_metadata.role` is `admin` | Sees every row |

An update or delete the policy hides changes no rows and raises no error. Check what came back if it matters.

## From the client

The generated client carries the types, and the same query returns different rows to different users:

```ts title="posts.ts"
import { createClient } from "../supatype/generated/client"

const supatype = createClient({ url: "http://localhost:18473", anonKey: "your-anon-key" })

export async function publishedPosts() {
  const { data, error } = await supatype.from("post").select("id, title").eq("status", "published")
  if (error) throw error
  return data
}

export async function writeDraft(title: string) {
  const { error } = await supatype.from("post").insert({ title })
  if (error) throw error
}
```

## Checking your own rules

Run `supatype push --dry-run` against a database before a change that matters, and read the `CREATE POLICY` statements. `supatype diff` lists the changes and who gains or loses access.

For every rule type, including comparisons on claims, time windows and membership tables, see [Access rules](/docs/schema/access-rules). For column level rules, see [Field access](/docs/schema/field-access). For teams and tenants, see [Multi-tenant Postgres with RLS](/docs/guides/multi-tenant-postgres-rls).

## What Supatype does not do

- **Take raw SQL as a rule.** A rule the types cannot express needs a hook or a Postgres function you write.
- **Follow ownership through more than one relation.**
- **Protect the service role.** `service_role` bypasses row level security, so it belongs on your server only.
