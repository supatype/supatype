/**
 * One link column of a relation to a model with a composite primary key, as the engine sends it in a
 * field's `options.keyColumns` and as the generated models document carries it.
 *
 * Declared once here because the CLI, `@supatype/common` and Studio all read it, and three copies of
 * a wire shape drift. Kept apart from the package index so a browser bundle can import it without the
 * node-only modules the index also exports.
 */
import { isBoolean, isShape, isString, type Guard } from "./json.js"

/** One column a relation to a composite-key model links through: one per field of the target's key, in the target's order. */
export interface ModelKeyColumn {
  /** The column on this model that holds the link. */
  readonly column: string
  /** The target's key field it holds. */
  readonly references: string
  /** Another field of this model declares the column too, so saving a link fills it only when empty. */
  readonly shared: boolean
}

/** Whether a value is one link column. */
export const isModelKeyColumn: Guard<ModelKeyColumn> = isShape({ column: isString, references: isString, shared: isBoolean })
