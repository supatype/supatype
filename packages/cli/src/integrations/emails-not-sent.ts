/**
 * Says that declared emails are not sent, so a push or a deploy does not silently accept a block that
 * does nothing. Delete this file and its two calls once the server sends them.
 */
import type { ExtractedSchemaAstV2 } from "@supatype/schema-extract/schema-ast-v2"
import { warn } from "../ui/messages.js"

export function warnEmailsNotSent(ast: Pick<ExtractedSchemaAstV2, "emails">): void {
  const names = ast.emails ?? []
  if (names.length === 0) return
  warn(`This schema declares emails (${names.join(", ")}), but this release does not send them yet. Nothing will be sent.`)
}
