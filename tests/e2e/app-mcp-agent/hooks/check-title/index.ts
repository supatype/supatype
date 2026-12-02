import { fieldValidator, type FieldValidator } from "../_supatype/hooks.ts"

// Refuses a title containing BAD, so one record in a batch can fail the whole batch.
const checkTitle: FieldValidator<"task", "title"> = (ctx) =>
  ctx.value.includes("BAD") ? "A title may not contain BAD" : true

export default fieldValidator(checkTitle)
