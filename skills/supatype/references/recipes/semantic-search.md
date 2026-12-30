# Search by meaning, up to 200 short documents

Supatype stores and indexes vectors, but its client cannot ask for the nearest ones. So this embeds
the query in a function, reads every row as the caller and ranks them there. That is only reasonable
for a small collection: the function refuses more than 200. If the person expects more, say that
search by meaning at that size is not supported (`ranked-search`). Ask them to set `OPENAI_API_KEY`.

`supatype/functions/semantic-search/index.ts`:

```ts
/** Every search reads every row, so both numbers are small on purpose. */
const MOST_DOCUMENTS = 200
const DIMENSIONS = 256

interface Context {
  url: string
  anonKey: string
  env: Record<string, string | undefined>
}

interface Row {
  id: string
  text: string
  embedding: number[]
}

function isNumbers(value: unknown): value is number[] {
  return Array.isArray(value) && value.every((item) => typeof item === "number")
}

function isRow(value: unknown): value is Row {
  if (typeof value !== "object" || value === null || !("id" in value && "text" in value && "embedding" in value)) return false
  return typeof value.id === "string" && typeof value.text === "string" && isNumbers(value.embedding)
}

/** OpenAI vectors have length one, so their dot product is the cosine similarity. */
function similarity(a: number[], b: number[]): number {
  return a.reduce((sum, value, index) => sum + value * (b[index] ?? 0), 0)
}

async function embed(text: string, key: string): Promise<number[]> {
  const res = await fetch("https://api.openai.com/v1/embeddings", {
    method: "POST",
    headers: { Authorization: `Bearer ${key}`, "content-type": "application/json" },
    body: JSON.stringify({ model: "text-embedding-3-small", input: text, dimensions: DIMENSIONS }),
  })
  const body: unknown = await res.json()
  const data = typeof body === "object" && body !== null && "data" in body && Array.isArray(body.data) ? body.data : []
  const first: unknown = data[0]
  if (typeof first === "object" && first !== null && "embedding" in first && isNumbers(first.embedding)) return first.embedding
  throw new Error("The embedding service did not return a vector")
}

export default async function semanticSearch(req: Request, ctx: Context): Promise<Response> {
  const key = ctx.env["OPENAI_API_KEY"]
  const authorization = req.headers.get("Authorization")
  if (key === undefined || authorization === null) return Response.json({ message: "Not available" }, { status: 401 })
  const input: unknown = await req.json()
  const query = typeof input === "object" && input !== null && "query" in input ? String(input.query) : ""
  const [res, wanted] = await Promise.all([
    fetch(`${ctx.url}/rest/v1/document?select=id,text,embedding&limit=${MOST_DOCUMENTS + 1}`, { headers: { Authorization: authorization, apikey: ctx.anonKey } }),
    embed(query, key),
  ])
  if (!res.ok) return Response.json({ message: "Could not read the documents" }, { status: res.status })
  const rows: unknown = await res.json()
  if (!Array.isArray(rows)) return Response.json({ message: "Could not read the documents" }, { status: 502 })
  if (rows.length > MOST_DOCUMENTS) {
    return Response.json({ message: `Search by meaning covers up to ${MOST_DOCUMENTS} documents` }, { status: 422 })
  }
  const found = rows.filter(isRow)
    .map((row) => ({ id: row.id, text: row.text, score: similarity(wanted, row.embedding) }))
    .sort((a, b) => b.score - a.score)
  return Response.json({ results: found.slice(0, 10) })
}
```

The `document` model is in the `vector-fields` recipe. Fill `embedding` with the same call when a
document is saved: after saving, the app calls a function that works out the embedding and stores it
with the person's own token.
