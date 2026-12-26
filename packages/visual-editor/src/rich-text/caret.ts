import { pathKey, type BlockPath } from "@supatype/client/bindings"
import type { EditContext } from "../edit-context.js"
import type { FieldLocation } from "../field-location.js"

/**
 * The block Studio selected last, until that block's empty rich text takes the caret. A block just
 * added is selected before the site has drawn it, so the selection is kept until its editor asks.
 */
export class CaretRequest {
  private wanted: { field: string; key: string } | null = null
  readonly stop: () => void

  constructor(ctx: EditContext) {
    this.stop = ctx.onSelect((field, path: BlockPath | null) => {
      this.wanted = path === null ? null : { field, key: pathKey(path) }
    })
  }

  /** Whether `loc` is rich text of the selected block. True once per selection. */
  take(loc: FieldLocation): boolean {
    const { wanted } = this
    if (wanted === null || loc.path === undefined || loc.field !== wanted.field || pathKey(loc.path) !== wanted.key) return false
    this.wanted = null
    return true
  }
}
