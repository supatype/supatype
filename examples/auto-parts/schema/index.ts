import type { Model, Optional, Public, UUID } from "@supatype/types"

/**
 * A post. Anyone may read and write it, so the example needs no sign-in: the table and the form
 * are the whole app.
 */
export type Post = Model<{
  id: UUID
  title: string
  body: Optional<string>
  published: boolean
}, {
  access: {
    read: Public
    create: Public
    update: Public
    delete: Public
  }
}>
