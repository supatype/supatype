import React from "react"
import { expectTypeOf } from "vitest"
import { AutoTable, type AutoTableProps } from "../../src/auto/table/AutoTable.js"
import { useRecordList, type Row } from "../../src/auto/table/use-record-list.js"

/**
 * Compile-time checks, run by `typecheck`: a row type given to the table or the list reaches the
 * cells the app draws, the row handlers, the bulk actions and the list's rows, and a field the row
 * does not have is an error. With no row type given, a row is the untyped record it always was.
 */

interface Post {
  title: string
  views: number
}

export const typedTable = (
  <AutoTable<Post>
    model="post"
    columns={[{ header: "Title", render: (row) => row.title.toUpperCase() }]}
    onClick={(row) => { expectTypeOf(row).toEqualTypeOf<Post>() }}
    actions={[{ label: "Count", run: (rows) => { expectTypeOf(rows).toEqualTypeOf<Post[]>() } }]}
  />
)

export const wrongField = (
  <AutoTable<Post>
    model="post"
    // @ts-expect-error `Post` has no `name`
    columns={[{ header: "Name", render: (row) => { void row.name; return null } }]}
  />
)

export const wrongHandler = (
  // @ts-expect-error `title` is a string, not a number
  <AutoTable<Post> model="post" onClick={(row: { title: number }) => { void row }} />
)

export const untypedTable = (
  <AutoTable
    model="post"
    columns={[{ header: "Title", render: (row) => { expectTypeOf(row).toEqualTypeOf<Row>(); return String(row["title"]) } }]}
    onClick={(row) => { expectTypeOf(row).toEqualTypeOf<Row>() }}
  />
)

/** Reading the props off the component, as a wrapper does, still gives the untyped row. */
export function usesComponentProps(props: React.ComponentProps<typeof AutoTable>): string {
  expectTypeOf(props).toEqualTypeOf<AutoTableProps>()
  const column = props.columns?.[0]
  return column !== undefined && typeof column === "object" && "render" in column ? String(column.render({ title: 1 })) : ""
}

export function useTypedList(): void {
  const list = useRecordList<Post>("post")
  expectTypeOf(list.rows).toEqualTypeOf<Post[]>()
  expectTypeOf(list.selection.selectedRows).toEqualTypeOf<Post[]>()
  expectTypeOf(list.rows[0]?.title).toEqualTypeOf<string | undefined>()
  // @ts-expect-error `Post` has no `name`
  void list.rows[0]?.name
}

export function useUntypedList(): void {
  expectTypeOf(useRecordList("post").rows).toEqualTypeOf<Row[]>()
}
