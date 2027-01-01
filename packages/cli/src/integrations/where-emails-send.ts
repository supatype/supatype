/** Says that declaring an email does not switch sending on, so nobody waits for one that is only recorded. */
import type { ExtractedSchemaAstV2 } from "@supatype/schema-extract/schema-ast-v2"
import { warn } from "../ui/messages.js"

export function sayWhereEmailsSend(ast: Pick<ExtractedSchemaAstV2, "emails">): void {
  const names = ast.emails ?? []
  if (names.length === 0) return
  warn(
    `This schema declares emails (${names.join(", ")}). They go out only where sending is turned on and the project has its own mail account. ` +
      "Anywhere else each one is recorded and not sent. See https://supatype.com/docs/schema#emails",
  )
}
