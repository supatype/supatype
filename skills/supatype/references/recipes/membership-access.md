# Teams and organisations

Mark the members table with `membership`, then use `MemberOf` on any model that belongs to a team.

A new team has no members, so the rules must also let its creator read it and add the first member:
themselves, as `admin`.

`supatype/schema/index.ts`:

```ts
import type { Any, AuthUid, CreatedBy, Eq, In, MemberOf, Model, Owner, Rows, SupatypeAuthUserId, UUID } from "@supatype/types"

export type Team = Model<{
  id: UUID
  name: string
  created_by: CreatedBy
}, {
  access: {
    read: Any<[MemberOf<"id">, Owner<"created_by">]>
    create: Owner<"created_by">
    update: MemberOf<"id", "admin">
    delete: MemberOf<"id", "admin">
  }
}>

export type TeamMember = Model<{
  id: UUID
  team_id: UUID
  user_id: SupatypeAuthUserId
  role: "member" | "admin"
}, {
  membership: { user: "user_id"; group: "team_id"; role: "role"; roles: ["member", "admin"] }
  access: {
    read: MemberOf<"team_id">
    create: Any<[MemberOf<"team_id", "admin">, In<"team_id", Rows<"team", "id", Eq<"created_by", AuthUid>>>]>
    update: MemberOf<"team_id", "admin">
    delete: MemberOf<"team_id", "admin">
  }
}>
```

The creator keeps the right to add members to their team, even if their own membership is removed.
