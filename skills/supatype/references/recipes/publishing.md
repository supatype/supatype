# Drafts and publishing

Add `versions: { drafts: true }` and let readers see only published rows with
`read: Lte<"published_at", Now>`. Do not add a `status` column.

`src/publish.ts`:

```ts
import { supatype } from "./supatype"

export async function saveDraft(id: string, title: string): Promise<void> {
  const { error } = await supatype.from("article").update({ title }).eq("id", id)
  if (error !== null) throw new Error(error.message)
}

export async function publish(id: string): Promise<void> {
  const { error } = await supatype.rpc("publish", { model_table: "article", record_id: id }, { schema: "supatype" })
  if (error !== null) throw new Error(error.message)
}
```

A `published_at` in the future schedules the record. Studio and Galley offer the same controls.
