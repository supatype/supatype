import type { HasMany, ManyToMany, Model, PrimaryKey, RelatedTo, UUID } from "@supatype/types"

// The schema behind `composite_relations.json` in the engine's tests: the CLI and the engine each
// write `Relationships` for it, and `relationships.txt` here is the text the CLI writes.

export type Membership = Model<{
  org: PrimaryKey<UUID>
  seat: PrimaryKey<string>
  name: string
  assignments: HasMany<Assignment>
  badges: ManyToMany<Badge>
}>

export type Badge = Model<{
  id: UUID
  label: string
}>

export type Assignment = Model<{
  id: UUID
  org: UUID
  membership: RelatedTo<Membership, { required: true }>
  reviewer: RelatedTo<Membership, { columns: ["org", "reviewer_seat"]; onDelete: "setNull" }>
  badge: RelatedTo<Badge>
}>
