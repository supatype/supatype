---
title: "Multi-tenant Postgres with row level security"
description: "Two ways to keep tenants apart in one Postgres database with Supatype: membership tables for teams, and tenanted models, with the SQL each one generates."
head:
  - tag: title
    content: "Multi-tenant row level security on Postgres, in TypeScript"
---

Supatype keeps tenants apart in one database with row level security. Use a membership table when a user can belong to several organisations, and `tenanted: true` when each signed-in user belongs to exactly one tenant named in their token.

The SQL below is output from the CLI, and the results come from running it on the `supatype/postgres` image.

## Organisations and members

A `membership` block on one model declares who belongs to which group, with ranked roles. `MemberOf<>` then works in any rule.

```ts title="schema/index.ts"
import type {
  Model, UUID, SupatypeAuthUserId, Immutable, MemberOf,
} from "@supatype/types"

export type Organisation = Model<{
  id: UUID
  name: string
}, {
  access: {
    read: MemberOf<"id">
    update: MemberOf<"id", "admin">
  }
}>

export type Membership = Model<{
  id: UUID
  user_id: SupatypeAuthUserId<{ onDelete: "cascade" }>
  organisation_id: Immutable<UUID>
  role: string
}, {
  membership: {
    user: "user_id"
    group: "organisation_id"
    role: "role"
    roles: ["member", "editor", "admin"]
  }
  indexes: [{ fields: ["organisation_id", "user_id"]; unique: true }]
  access: {
    read: MemberOf<"organisation_id">
    create: MemberOf<"organisation_id", "admin">
    update: MemberOf<"organisation_id", "admin">
    delete: MemberOf<"organisation_id", "admin">
  }
}>

export type Project = Model<{
  id: UUID
  organisation_id: Immutable<UUID>
  name: string
}, {
  indexes: [{ fields: ["organisation_id"] }]
  access: {
    read: MemberOf<"organisation_id">
    create: MemberOf<"organisation_id", "editor">
    update: MemberOf<"organisation_id", "editor">
    delete: MemberOf<"organisation_id", "admin">
  }
}>
```

`Immutable<>` stops a row moving between tenants. Without it, a user who is an editor in two organisations could move a project from one to the other, because both pass the update rule.

### The SQL

The push creates a function that returns the caller's organisations, and every policy calls it. It is `SECURITY DEFINER`, so the membership table can guard itself without recursion.

```sql
CREATE OR REPLACE FUNCTION "_supatype"."groups_of_membership"(min_role text DEFAULT NULL)
  RETURNS SETOF uuid LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $groups$
  SELECT m."organisation_id" FROM "public"."membership" AS m
  WHERE m."user_id" = (SELECT _supatype.jwt_uid())
    AND (CASE m."role"::text WHEN 'member' THEN 1 WHEN 'editor' THEN 2 WHEN 'admin' THEN 3 ELSE 0 END
         >= CASE WHEN min_role IS NULL THEN 1 ELSE CASE min_role WHEN 'member' THEN 1 WHEN 'editor' THEN 2 WHEN 'admin' THEN 3 ELSE 99 END END)
$groups$;

CREATE POLICY "project_select" ON "public"."project"
FOR SELECT USING (
    "project"."organisation_id" = ANY (ARRAY(SELECT "_supatype"."groups_of_membership"()))
  );
CREATE POLICY "project_insert" ON "public"."project"
FOR INSERT WITH CHECK (
    "project"."organisation_id" = ANY (ARRAY(SELECT "_supatype"."groups_of_membership"('editor')))
  );
CREATE POLICY "project_update" ON "public"."project"
FOR UPDATE USING (
    "project"."organisation_id" = ANY (ARRAY(SELECT "_supatype"."groups_of_membership"('editor')))
  ) WITH CHECK (
    "project"."organisation_id" = ANY (ARRAY(SELECT "_supatype"."groups_of_membership"('editor')))
  );
CREATE POLICY "project_delete" ON "public"."project"
FOR DELETE USING (
    "project"."organisation_id" = ANY (ARRAY(SELECT "_supatype"."groups_of_membership"('admin')))
  );
```

### What was refused

With two organisations, Acme and Globex:

| Caller | Attempt | Result |
| --- | --- | --- |
| A `member` of Acme | List projects | Acme's only |
| A `member` of Acme | Create a project | Refused: needs `editor` |
| An admin of Globex only | List projects | Globex's only |
| An admin of Globex only | Create a project in Acme, or add themselves to Acme | Refused by row level security |
| An admin of Globex only | Rename Acme's project | `UPDATE 0` |
| An admin of Acme and editor of Globex | Move a project from Acme to Globex | `column "organisation_id" of "public.project" cannot be changed after the row is created` |

### Creating the first organisation

`Organisation` has no `create` rule, and only an admin can add a member, so a new organisation is created by your server with the service role key:

```ts title="server/create-organisation.ts"
import { createClient } from "../supatype/generated/client"

const admin = createClient({
  url: process.env.PUBLIC_SUPATYPE_URL!,
  anonKey: process.env.ANON_KEY!,
  serviceRoleKey: process.env.SERVICE_ROLE_KEY!,
})

export async function createOrganisation(name: string, userId: string): Promise<string> {
  const id = crypto.randomUUID()
  const organisation = await admin.from("organisation").insert({ id, name })
  if (organisation.error) throw organisation.error
  const owner = await admin.from("membership").insert({ organisation_id: id, user_id: userId, role: "admin" })
  if (owner.error) throw owner.error
  return id
}
```

Check who is calling before you run it, and take `userId` from their verified session, not from the request body. The two inserts are separate requests, so use a transaction with [`@supatype/server`](/docs/server-client#transactions) if a half-made organisation would be a problem.

## One tenant per user

When the token already names the caller's tenant, as with [Shopify sign-in](/docs/integrations), mark the model `tenanted`:

```ts title="schema/index.ts"
import type { Model, UUID, LoggedIn, Role } from "@supatype/types"

export type Product = Model<{
  id: UUID
  title: string
}, {
  tenanted: true
  access: {
    read: LoggedIn
    create: LoggedIn
    update: LoggedIn
    delete: Role<"admin">
  }
}>
```

The push adds an indexed `tenant` column, filled from the `app_metadata.tenant` claim, and a restrictive policy for each operation. A restrictive policy narrows the model's own rules: a row must pass both.

```sql
CREATE TABLE IF NOT EXISTS "public"."product" (
    "id" UUID CONSTRAINT "product_pkey" PRIMARY KEY DEFAULT gen_random_uuid(),
    "title" TEXT NOT NULL,
    "tenant" TEXT NOT NULL DEFAULT _supatype.jwt_claim_text('app_metadata.tenant')
);

CREATE INDEX IF NOT EXISTS "product_tenant_idx" ON "public"."product" USING btree ("tenant");

CREATE POLICY "product_tenant_select" ON "public"."product"
AS RESTRICTIVE FOR SELECT USING (
    ("tenant" = _supatype.jwt_claim_text('app_metadata.tenant'))
    OR (SELECT _supatype.jwt_role()) = 'service_role'
    OR ((SELECT _supatype.jwt_claim_text('supatype_studio')) IN ('read', 'write') AND current_setting('supatype.in_rule', true) IS DISTINCT FROM 'on')
  );
```

A caller from tenant `a.example` saw only that tenant's products, and a new row took their tenant without being told. Inserting a row for `b.example` was refused by `product_tenant_insert`. A signed-in caller with no tenant claim saw nothing.

`tenanted` needs schema engine 0.16.0 or newer. The CLI refuses an older pinned engine rather than push a table with no isolation.

## What Supatype does not do

- **A database or schema per tenant.** Both patterns share tables and separate rows.
- **Hide tenants from your own server.** The service role key, and Studio, see every tenant.
- **Invite flows or an organisation switcher.** You build those on the tables above.

See also [Row level security in TypeScript](/docs/guides/row-level-security-typescript) and [Team membership](/docs/schema/access-rules).
