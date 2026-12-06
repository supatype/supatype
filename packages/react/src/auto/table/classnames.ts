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
  /** The count of ticked rows. */
  bulk?: string | undefined
  /** Each bulk action button. */
  action?: string | undefined
  /** The table itself. */
  table?: string | undefined
  /** The heading section of the table. */
  head?: string | undefined
  /** Each heading cell. */
  header?: string | undefined
  /** The button in a heading that sorts by its column. */
  headerButton?: string | undefined
  /** The body section of the table. */
  body?: string | undefined
  /** Each row of the body. */
  row?: string | undefined
  /** Each cell of the body. */
  cell?: string | undefined
  /** The padlock in a cell whose value the server withheld. */
  withheld?: string | undefined
  /** Each box that ticks a row, and the one that ticks the page. */
  checkbox?: string | undefined
  /** The message in place of rows. */
  empty?: string | undefined
  /** The pager under the table. */
  pager?: string | undefined
  /** The message that says why a read or an action failed. */
  error?: string | undefined
}
