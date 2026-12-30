# Saved data with access rules

Declare a model and state all four rules. An operation without a rule is refused.

`supatype/schema/index.ts`:

```ts
import type { CreatedBy, Model, Owner, UUID } from "@supatype/types"

export type Note = Model<{
  id: UUID
  text: string
  created_by: CreatedBy<{ onDelete: "cascade" }>
}, {
  access: {
    read: Owner<"created_by">
    create: Owner<"created_by">
    update: Owner<"created_by">
    delete: Owner<"created_by">
  }
}>
```

Read and write with the generated client or the hooks. The rules filter the rows, so do not add
an owner filter in the app.

`src/Tasks.tsx`:

```tsx
import { useMutation, useQuery } from "@supatype/react"

export function Tasks() {
  const { data, error, loading } = useQuery("task", { order: { column: "created_at", ascending: false } })
  const { mutate: add, error: addError } = useMutation("task", "insert")
  if (loading) return <p>Loading</p>
  if (error !== null) return <p role="alert">{error.message}</p>
  return (
    <>
      <button type="button" onClick={() => void add({ title: "New task" })}>Add</button>
      {addError !== null && <p role="alert">{addError.message}</p>}
      {data?.length === 0 && <p>Nothing yet.</p>}
      <ul>{data?.map((task) => <li key={task.id}>{task.title}</li>)}</ul>
    </>
  )
}
```

Never leave `create`, `update` or `delete` as `Public` unless the person asked for that.
