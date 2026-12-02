import { hook, type BeforeChange } from "../_supatype/hooks.ts"

// Stamps internal_score so the test can see which hook ran on which row: 100 for an insert, 200 for
// an update. The field is masked for everyone but an admin, so only SQL as the owner shows it.
const stamp: BeforeChange<"task"> = (ctx) => {
  if (ctx.operation === "insert") {
    return { rows: ctx.rows.map((row) => ({ ...row, internal_score: 100 })) }
  }
  return { patch: { ...ctx.patch, internal_score: 200 } }
}

export default hook(stamp)
