export type EmailErrorKind =
  | "bad_design"
  | "bad_link"
  | "bad_template"
  | "bad_value"
  | "too_large"
  | "too_many_blocks"
  | "unknown_block"
  | "unknown_merge_tag"

/** Why an email could not be drawn. `detail` is the merge tag, block type or link at fault. */
export class EmailRenderError extends Error {
  constructor(readonly kind: EmailErrorKind, readonly detail: string) {
    super(`${kind}: ${detail}`)
    this.name = "EmailRenderError"
  }
}
