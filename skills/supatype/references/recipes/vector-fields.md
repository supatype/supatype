# Embeddings

Store an embedding in a `Vector<>` column of the length you ask the model for, with an `hnsw` index.

`supatype/schema/index.ts`:

```ts
import type { LoggedIn, Model, Optional, UUID, Vector } from "@supatype/types"

export type Document = Model<{
  id: UUID
  text: string
  embedding: Optional<Vector<256>>
}, {
  indexes: [{ fields: ["embedding"]; using: "hnsw"; distance: "cosine" }]
  access: { read: LoggedIn; create: LoggedIn; update: LoggedIn; delete: LoggedIn }
}>
```

The client cannot ask for nearest neighbours. See the `semantic-search` recipe for small
collections; a large one is `ranked-search`, which is not supported.
