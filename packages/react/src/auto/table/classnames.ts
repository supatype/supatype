/**
 * Class names for the parts of a table. `className` on the table reaches its outermost element;
 * these reach what is inside. A slot with no element at the moment, such as `error` when nothing
 * failed, is ignored.
 */
export interface TableClassNames {
  /** The row above the table: search, filters and bulk actions. */
  toolbar?: string | undefined
  /** The search box. */
  search?: string | undefined
  /** Each filter control. */
  filter?: string | undefined
  /** The table itself. */
  table?: string | undefined
  /** Each heading cell. */
  header?: string | undefined
  /** Each row of the body. */
  row?: string | undefined
  /** Each cell of the body. */
  cell?: string | undefined
  /** The message in place of rows. */
  empty?: string | undefined
  /** The pager under the table. */
  pager?: string | undefined
  /** The message that says why a read or an action failed. */
  error?: string | undefined
  /** Each bulk action button. */
  action?: string | undefined
}
