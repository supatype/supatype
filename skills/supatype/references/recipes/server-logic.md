# Server logic

Prefer what the database can hold: access rules, `constraints`, `Between<>` and `Generated<>`. An
app builder cannot add code that runs around a write, so use a function for a calculation the person must not be able to change.
There is no transaction across separate requests, so do not check and then write when two people
could race; that is `transactions`, which is not supported.

`supatype/functions/quote/index.ts`:

```ts
const UNIT_PENCE = 1250

export default async function quote(req: Request): Promise<Response> {
  const input: unknown = await req.json()
  const quantity = typeof input === "object" && input !== null && "quantity" in input ? Number(input.quantity) : Number.NaN
  if (!Number.isInteger(quantity) || quantity < 1 || quantity > 100) {
    return Response.json({ message: "Choose between 1 and 100" }, { status: 400 })
  }
  return Response.json({ totalPence: quantity * UNIT_PENCE })
}
```
