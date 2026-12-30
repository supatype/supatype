# Search

Matching part of a word or phrase is built in. There is no relevance ranking.

`src/Search.tsx`:

```tsx
import { useQuery } from "@supatype/react"
import { useState } from "react"

export function Search() {
  const [text, setText] = useState("")
  const { data, error } = useQuery("task", { search: { columns: ["title"], text }, limit: 20 })
  return (
    <>
      <input type="search" aria-label="Search" value={text} onChange={(event) => setText(event.target.value)} />
      {error !== null && <p role="alert">{error.message}</p>}
      <ul>{data?.map((task) => <li key={task.id}>{task.title}</li>)}</ul>
    </>
  )
}
```

`AutoTable` shows a search box by itself. Outside React, use `.ilike("title", "%word%")`.
