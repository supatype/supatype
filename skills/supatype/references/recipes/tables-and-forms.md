# Tables and forms

Web React only. Pass the generated model details to the provider, then draw by table name.
React Native has no table or form library: write the screens with `useQuery` and `useMutation`.

`src/Tasks.tsx`:

```tsx
import { AutoForm, AutoTable } from "@supatype/react/auto"
import { useState } from "react"

export function Tasks() {
  const [id, setId] = useState<string | null>(null)
  return (
    <>
      <AutoTable model="task" columns={["title", "done"]} onClick={(row) => setId(String(row["id"]))} />
      <AutoForm key={id ?? "new"} model="task" include={["title", "done"]} {...(id !== null && { id })} />
    </>
  )
}
```

The parts use Tailwind classes. Tailwind 4 must be told to scan them:

```css
@import "tailwindcss";
@source "../node_modules/@supatype/ui/dist";
@source "../node_modules/@supatype/react/dist/auto";
```
