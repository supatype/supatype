import React, { useEffect, useState } from "react"
import type { AnyDatabase } from "@supatype/client"
import type { ModelFieldDetails } from "@supatype/common/model-details"
import { useSupatype } from "../../context.js"
import { FieldError } from "../field-error.js"
import { ChildRowsContext, type ChildRows } from "../form/child-form-context.js"
import { mayCreate, mayDelete, mayUpdate, rowsFromRead, type ChildRelation, type ChildRow, type RowProblem } from "../form/child-rows.js"
import { columnsToRead, isLocked } from "../form/record-shape.js"
import { readRows } from "../lib/read-rows.js"
import { cn, useAutoParts } from "../parts.js"
import { Root } from "../root.js"
import { type FieldInputProps } from "./contract.js"
import { FieldInput, InputForWidget } from "./FieldInput.js"
import { FieldHint } from "./field-parts.js"
import { IconTrash } from "./icons.js"

/** The relation a form edits, and the form's rows. */
export interface ChildEditing {
  relation: ChildRelation
  rows: ChildRows
}

/** Why the rows of a relation could not be read, or null while they can. */
function useRelationRows({ relation, rows }: ChildEditing, ownerId: string | null): string | null {
  const client = useSupatype<AnyDatabase>()
  const [error, setError] = useState<string | null>(null)
  const loaded = rows.state.rows[relation.field] !== undefined
  const { load } = rows
  useEffect(() => {
    if (loaded) return
    if (ownerId === null) {
      load(relation.field, [])
      return
    }
    let cancelled = false
    const key = relation.target.primaryKey[0]
    const read = client.from(relation.target.tableName).select(columnsToRead(relation.target)).eq(relation.linkColumn, ownerId)
    void readRows((key === undefined ? read : read.order(key)).limit(relation.max)).then((found) => {
      if (cancelled) return
      if (found.error === null) load(relation.field, rowsFromRead(relation, found.rows))
      else setError(found.error)
    })
    return () => { cancelled = true }
  }, [client, relation, ownerId, loaded, load])
  return error
}

/** What each row's pieces need from the field around them. */
interface RowContext {
  editing: ChildEditing
  readOnly: boolean
  classNames: FieldInputProps["classNames"]
}

/** Whether a person may change a field of a row: the field is not locked, the row may be updated if it exists, and the field is not read only. */
function isEditable(context: RowContext, row: ChildRow, field: ModelFieldDetails): boolean {
  const { relation } = context.editing
  if (context.readOnly) return false
  if (row.key !== undefined && !mayUpdate(relation)) return false
  return !isLocked(relation.target, field, row.key === undefined ? "create" : "edit")
}

/** One field of one row, drawn by the input its type calls for, with why it was refused under it. */
function CellInput({ context, row, field, problem }: { context: RowContext; row: ChildRow; field: ModelFieldDetails; problem: RowProblem | undefined }): React.ReactElement {
  const { relation, rows } = context.editing
  const error = problem?.fields[field.name]
  return (
    <>
      <InputForWidget
        config={field}
        value={row.values[field.name]}
        onChange={(value) => { rows.edit(relation.field, row.id, field.name, value) }}
        readOnly={!isEditable(context, row, field)}
        record={row.values}
        {...(error !== undefined && { error })}
        classNames={context.classNames}
      />
      {error !== undefined && <FieldError className={context.classNames?.error}>{error}</FieldError>}
    </>
  )
}

/** The button that takes a row out; a row that exists can be taken out only when the schema lets rows be deleted. */
function RemoveRow({ context, row, label }: { context: RowContext; row: ChildRow; label: string }): React.ReactElement | null {
  const { IconButton } = useAutoParts()
  const { relation, rows } = context.editing
  if (context.readOnly || (row.key !== undefined && !mayDelete(relation))) return null
  return (
    <IconButton label={label} className={context.classNames?.button} onClick={() => { rows.remove(relation.field, row.id) }}>
      <IconTrash size={16} />
    </IconButton>
  )
}

/** One row of a has-many's table: a cell for each field, then the row's remove button and what is wrong with the row. */
function ChildTableRow({ context, row, index }: { context: RowContext; row: ChildRow; index: number }): React.ReactElement {
  const { Tr, Td } = useAutoParts()
  const { relation, rows } = context.editing
  const problem = rows.state.errors[relation.field]?.[row.id]
  return (
    <Tr data-child-row={relation.field}>
      {relation.columns.map((field) => (
        <Td key={field.name} className={context.classNames?.item}>
          <CellInput context={context} row={row} field={field} problem={problem} />
        </Td>
      ))}
      <Td>
        <RemoveRow context={context} row={row} label={`Remove ${relation.target.label} ${index + 1}`} />
        {problem?.message !== undefined && <FieldError className={context.classNames?.error}>{problem.message}</FieldError>}
      </Td>
    </Tr>
  )
}

function ChildTable({ context, rows }: { context: RowContext; rows: readonly ChildRow[] }): React.ReactElement {
  const { Table, THead, TBody, Tr, Th, Text } = useAutoParts()
  const { relation } = context.editing
  return (
    <Table aria-label={relation.target.labelPlural}>
      <THead>
        <Tr>
          {relation.columns.map((field) => <Th key={field.name} scope="col">{field.label}</Th>)}
          <Th scope="col"><Text className="sr-only">Actions</Text></Th>
        </Tr>
      </THead>
      <TBody>{rows.map((row, index) => <ChildTableRow key={row.id} context={context} row={row} index={index} />)}</TBody>
    </Table>
  )
}

/** "Add Interface field" and how many of the most there are. */
function AddRow({ context, count }: { context: RowContext; count: number }): React.ReactElement | null {
  const { Button, Surface } = useAutoParts()
  const { relation, rows } = context.editing
  if (context.readOnly || !mayCreate(relation)) return null
  const full = count >= relation.max
  return (
    <Surface className="mt-2 flex items-center justify-between gap-2">
      <Button type="button" variant="secondary" size="md" className={context.classNames?.button} disabled={full} onClick={() => { rows.add(relation.field) }}>
        {`Add ${relation.target.label}`}
      </Button>
      {relation.kind === "hasMany" && <FieldHint className={context.classNames?.hint}>{`${count} of at most ${relation.max}`}</FieldHint>}
    </Surface>
  )
}

/** The one row of a has-one: its fields as a small form, taken out only while it is not saved. */
function DetailForm({ context, row }: { context: RowContext; row: ChildRow }): React.ReactElement {
  const { Card } = useAutoParts()
  const { relation, rows } = context.editing
  const problem = rows.state.errors[relation.field]?.[row.id]
  return (
    <Card padding="sm" className={cn("mb-2", context.classNames?.item)}>
      {relation.columns.map((field) => (
        <FieldInput
          key={field.name}
          config={field}
          value={row.values[field.name]}
          onChange={(value) => { rows.edit(relation.field, row.id, field.name, value) }}
          readOnly={!isEditable(context, row, field)}
          record={row.values}
          {...(problem?.fields[field.name] !== undefined && { error: problem.fields[field.name] })}
        />
      ))}
      {problem?.message !== undefined && <FieldError className={context.classNames?.error}>{problem.message}</FieldError>}
      {row.key === undefined && <RemoveRow context={context} row={row} label={`Remove ${relation.target.label}`} />}
    </Card>
  )
}

function ChildRowsBody({ context, rows }: { context: RowContext; rows: readonly ChildRow[] }): React.ReactElement {
  const { Text } = useAutoParts()
  const { relation } = context.editing
  if (relation.kind === "hasOne") return <>{rows.map((row) => <DetailForm key={row.id} context={context} row={row} />)}</>
  if (rows.length === 0) return <Text tone="muted" className="text-xs">{`No ${relation.target.labelPlural.toLowerCase()} yet.`}</Text>
  return <ChildTable context={context} rows={rows} />
}

/**
 * A relation the model's schema lets a form write with the record: a has-many as an inline table of
 * rows (add, change and remove them), a has-one as a small form for its one row. The rows are the
 * form's, not this input's: nothing is written until the form is saved, and then the record and its
 * rows go in one request. A field of a row is drawn by the same input it would have on its own
 * form, and checked by the same rules.
 */
export function ChildRowsInput(props: FieldInputProps & { editing: ChildEditing }): React.ReactElement {
  const { editing } = props
  const { relation, rows } = editing
  const owner = props.record?.[relation.ownerKey]
  const loadError = useRelationRows(editing, owner === undefined || owner === null ? null : String(owner))
  const held = rows.state.rows[relation.field]
  const context: RowContext = { editing, readOnly: props.readOnly, classNames: props.classNames }
  // The rows of a child are drawn by their own inputs, which must not take a field of the same name as one of the parent's children for one.
  return (
    <Root className={props.className}>
      <ChildRowsContext.Provider value={null}>
        {held !== undefined && <ChildRowsBody context={context} rows={held} />}
        {held !== undefined && <AddRow context={context} count={held.length} />}
      </ChildRowsContext.Provider>
      {loadError !== null && <FieldError className={props.classNames?.error}>{loadError}</FieldError>}
    </Root>
  )
}
