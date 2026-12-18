import type { LoggedIn, Model, Owner, UUID } from "@supatype/types"

/** A versioned model: the API creates and edits its records as drafts, published later. */
export type article = Model<{
  id: UUID
  title: string
  owner_id: UUID
}, {
  versions: { drafts: true, keep: 5 }
  access: {
    read: Owner<"owner_id">
    create: LoggedIn
    update: Owner<"owner_id">
    delete: Owner<"owner_id">
  }
}>
